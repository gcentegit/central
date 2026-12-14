import { describe, expect, test } from 'bun:test'
import { coveredBy, pathCovered, toContainer, type CoverRow } from './coverage'
import { checkFiles, composeDatabases, databaseRows, fromRuns } from './dokploy'
import { safeUrl } from './http'
import { backupState, maxAgeMs } from './rules'
import { parseSqliteScan } from './sqlite'
import { containerOf, projectByName } from './sync'
import { fromZerobyte, type ZerobyteSchedule } from './zerobyte'

const H = 3_600_000
const now = Date.parse('2026-12-14T12:00:00Z')
const ago = (h: number) => new Date(now - h * H)

describe('cuándo avisa un respaldo', () => {
  const row = { status: 'ok', schedule: '0 3 * * *', lastOkAt: ago(9), lastError: null, firstSeenAt: ago(900) }
  const state = (over: object, read: Date | null = ago(1)) => backupState({ ...row, ...over }, read, now)
  test('una diaria avisa al pasar de 26 horas', () => {
    expect(state({ lastOkAt: ago(25.9) }).alert).toBeUndefined()
    expect(state({ lastOkAt: ago(26.1) }).alert?.level).toBe('warning')
  })
  test('una semanal o mensual no avisa antes de tiempo', () => {
    expect(state({ schedule: '0 3 * * 0', lastOkAt: ago(6 * 24) }).alert).toBeUndefined()
    expect(state({ schedule: '0 3 * * 0', lastOkAt: ago(8 * 24) }).alert).toBeDefined()
    expect(state({ schedule: '0 3 1 * *', lastOkAt: ago(30 * 24) }).alert).toBeUndefined()
    expect(maxAgeMs('0 */6 * * *')).toBe(26 * H)
  })
  test('fallida o inexistente es crítica', () => {
    expect(state({ status: 'error' }).alert?.level).toBe('critical')
    expect(state({ status: 'missing' }).alert?.level).toBe('critical')
  })
  test('sin poder leer el origen no se acusa a la copia de ir atrasada', () => {
    expect(state({ lastOkAt: ago(100) }, ago(50))).toEqual({ tone: 'muted', label: 'Sin dato' })
  })
  test('recién creada espera a su primera copia; desactivada no avisa', () => {
    expect(state({ status: 'never', lastOkAt: null, firstSeenAt: ago(2) }).alert).toBeUndefined()
    expect(state({ status: 'never', lastOkAt: null, firstSeenAt: ago(30) }).alert).toBeDefined()
    expect(state({ status: 'disabled', lastOkAt: null }).alert).toBeUndefined()
  })
})

describe('Dokploy', () => {
  const run = (status: string, h: number) => ({ status, createdAt: ago(h).toISOString() })
  test('la última ejecución manda y se recuerda la última buena', () => {
    const r = fromRuns([run('done', 33), run('error', 9)], true)
    expect(r.status).toBe('error')
    expect(r.lastOkAt).toEqual(ago(33))
  })
  test('terminada pero sin fichero en el destino es un fallo', () => {
    const b = { externalId: '1', kind: 'database' as const, name: 'x', names: [], destination: 'R2', status: 'ok' as const, lastOkAt: ago(9) }
    expect(checkFiles(b, []).status).toBe('error')
    expect(checkFiles(b, [{ size: 0, at: ago(9) }]).status).toBe('error')
    expect(checkFiles(b, [{ size: 10, at: ago(33) }])).toMatchObject({ status: 'error', lastOkAt: ago(33) })
    expect(checkFiles(b, [{ size: 5, at: ago(33) }, { size: 10, at: ago(8.9) }])).toMatchObject({ status: 'ok', size: 10 })
  })
  const svc = { id: 's1', type: 'postgres', name: 'bd', appName: 'web-bd-ab12', status: 'done', projectName: 'Web', environmentName: 'production' }
  const backup = { backupId: 'b1', schedule: '0 3 * * *', enabled: true, database: 'app', databaseType: 'postgres', destination: { destinationId: 'd', name: 'MinIO' }, deployments: [] }
  test('una base de datos sin copia activa se señala', () => {
    expect(databaseRows(svc, []).map((r) => r.status)).toEqual(['missing'])
    expect(databaseRows(svc, [{ ...backup, enabled: false }]).map((r) => r.status)).toEqual(['disabled', 'missing'])
    expect(databaseRows(svc, [backup]).map((r) => r.status)).toEqual(['never'])
    expect(databaseRows({ ...svc, status: 'idle' }, [])).toEqual([])
  })
  test('encuentra las bases de datos de un compose por su imagen', () => {
    const file = 'services:\n  db:\n    image: postgres:17-alpine\n  web:\n    image: ghcr.io/x/web\n  m:\n    image: prometheuscommunity/postgres-exporter\n  v:\n    image: "pgvector/pgvector:pg17"\n  sin:\n    build: .\n'
    expect(composeDatabases(file).map((d) => d.name)).toEqual(['db', 'v'])
    expect(composeDatabases(': mal [')).toEqual([])
    const rows = databaseRows({ ...svc, type: 'compose', appName: 'web-ab' }, [{ ...backup, serviceName: 'db' }], file)
    expect(rows.map((r) => [r.status, r.appName])).toEqual([['never', 'web-ab-db'], ['missing', 'web-ab-v']])
  })
})

describe('Zerobyte', () => {
  const s = { shortId: 'z', name: 'casa', enabled: true, cronExpression: '0 4 * * *', lastBackupAt: ago(8).getTime(), lastBackupStatus: 'success', lastBackupError: null, volume: { name: 'v', agentId: 'local', config: { backend: 'directory', path: '/userdata' } }, repository: { name: 'pCloud' } } as ZerobyteSchedule
  test('un intento fallido no cuenta como copia buena', () => {
    expect(fromZerobyte(s)).toMatchObject({ status: 'ok', lastOkAt: ago(8), covers: { type: 'path', base: '/userdata', host: null } })
    expect(fromZerobyte({ ...s, lastBackupStatus: 'error', lastBackupError: 'sin red\ntraza' })).toMatchObject({ status: 'error', lastOkAt: null, lastError: 'sin red' })
    expect(fromZerobyte({ ...s, lastBackupStatus: 'warning', lastBackupError: 'Backup was stopped by the user' }).status).toBe('error')
  })
  test('lo que no se sabe situar no cubre nada', () => {
    expect(fromZerobyte({ ...s, volume: { name: 'v', agentId: 'local', config: { backend: 'rclone', path: '/x' } } }).covers).toEqual({ type: 'unknown' })
    expect(fromZerobyte({ ...s, volume: { name: 'v', agentId: 'otro', config: null } }).covers).toEqual({ type: 'unknown' })
  })
})

describe('qué copia cubre una SQLite', () => {
  const mounts = [{ source: '/home/ubuntu', destination: '/userdata' }, { source: '/home/ubuntu/zb', destination: '/var/lib/zerobyte' }]
  const path = (over = {}) => ({ type: 'path' as const, host: null, base: '/userdata', include: [], exclude: [], ...over })
  const servers = [{ id: 'dev', hosts: ['1.1.1.1'], zerobyteMounts: mounts }, { id: 'prod', hosts: ['2.2.2.2'], zerobyteMounts: [] }]
  const rows = (covers: CoverRow['covers'], good = true): CoverRow[] => [{ label: 'copia', volumeServerId: null, covers, good }]
  const file = { serverId: 'dev', path: '/home/ubuntu/app/data/x.db', volume: null }
  test('traduce la ruta del servidor a la del contenedor de Zerobyte', () => {
    expect(toContainer('/home/ubuntu/app/x.db', mounts)).toBe('/userdata/app/x.db')
    expect(toContainer('/home/ubuntu/zb/x.db', mounts)).toBe('/var/lib/zerobyte/x.db')
    expect(toContainer('/home/ubuntu2/x.db', mounts)).toBeNull()
    expect(coveredBy(file, rows(path()), servers)).toBe('copia')
  })
  test('la misma ruta en otro servidor no está cubierta, ni si la copia nunca ha ido bien', () => {
    expect(coveredBy({ ...file, serverId: 'prod' }, rows(path()), servers)).toBeNull()
    expect(coveredBy(file, rows(path(), false), servers)).toBeNull()
    expect(coveredBy({ ...file, serverId: 'prod', path: '/srv/x.db' }, rows(path({ host: '2.2.2.2', base: '/srv' })), servers)).toBe('copia')
  })
  test('respeta lo incluido y lo excluido', () => {
    const p = '/userdata/app/data/x.db'
    expect(pathCovered(p, path({ exclude: ['*.db'] }))).toBe(false)
    expect(pathCovered(p, path({ exclude: ['data'] }))).toBe(false)
    expect(pathCovered(p, path({ exclude: ['/app/**/x.db'] }))).toBe(false)
    expect(pathCovered(p, path({ exclude: ['*.log', 'node_modules'] }))).toBe(true)
    expect(pathCovered(p, path({ include: ['/app'] }))).toBe(true)
    expect(pathCovered(p, path({ include: ['/otra'] }))).toBe(false)
    expect(pathCovered(p, path({ exclude: ['!*.db'] }))).toBe(false)
  })
  test('un volumen de Dokploy cubre sus ficheros', () => {
    const f = { serverId: 'prod', path: '/var/lib/docker/volumes/datos/_data/x.db', volume: 'datos' }
    expect(coveredBy(f, rows({ type: 'volume', volume: 'datos' }), servers)).toBe('copia')
    expect(coveredBy(f, rows({ type: 'volume', volume: 'otro' }), servers)).toBeNull()
    expect(coveredBy(f, [{ ...rows({ type: 'volume', volume: 'datos' })[0], volumeServerId: 'dev' }], servers)).toBeNull()
  })
})

test('la búsqueda asigna cada fichero a su contenedor y separa las carpetas de Zerobyte', () => {
  const out = ['M\t/zb\tghcr.io/nicotsx/zerobyte:v0.46\ttrue\tbind\t\t/home/u\t/userdata', 'M\tapp_web\timg\tfalse\tvolume\tdatos\t/var/lib/docker/volumes/datos/_data\t/data', 'M\t/otro-1\timg\ttrue\tbind\t\t/home/u/app\t/app',
    'F\t4096\t1765000000\t/var/lib/docker/volumes/datos/_data/a.db', 'F\t10\t1765000000\t/home/u/app/b.sqlite', 'FIN'].join('\n')
  const r = parseSqliteScan(out)
  expect(r.zerobyteMounts).toEqual([{ source: '/home/u', destination: '/userdata' }])
  expect(r.files.map((f) => [f.container, f.volume])).toEqual([['app_web', 'datos'], ['otro-1', null]])
})

test('empareja por contenedor y por nombre solo si no hay duda', () => {
  const c = (name: string) => ({ name, serverId: 's', projectService: null })
  expect(containerOf('web-bd-ab12', [c('web-bd'), c('web-bd-ab12')])?.name).toBe('web-bd-ab12')
  expect(containerOf('web-ab-db', [c('web-ab-db-1')])?.name).toBe('web-ab-db-1')
  expect(containerOf('web-ab', [c('web-ab-db-1')])).toBeNull()
  const ps = [{ id: '1', name: 'Mi Cesta', slug: 'micesta' }, { id: '2', name: 'Web', slug: 'web' }, { id: '3', name: 'web', slug: 'web-2' }]
  expect(projectByName(['micesta'], ps)).toBe('1')
  expect(projectByName(['web'], ps)).toBeNull()
})

test('la clave solo viaja sin cifrar por la red local', () => {
  expect(['https://x.com', 'http://192.168.50.4:3000', 'http://100.90.1.2', 'http://localhost:4096', 'http://nas.local'].every(safeUrl)).toBe(true)
  expect(['http://panel.ejemplo.com', 'http://141.145.1.1:3000', 'http://172.40.0.1', 'ftp://x'].some(safeUrl)).toBe(false)
})
