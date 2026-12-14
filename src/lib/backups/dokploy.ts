/**
 * Copias de bases de datos y volúmenes configuradas en Dokploy, y bases de datos que no tienen ninguna.
 * Dokploy devuelve también contraseñas de las bases de datos: los esquemas solo dejan pasar lo que se usa.
 */
import { parse } from 'yaml'
import { z } from 'zod'
import { getJson, SourceError } from './http'
import type { BackupSource, ReadBackup } from './types'

const DB_TYPES = ['postgres', 'mysql', 'mariadb', 'mongo', 'libsql'] as const
const HOUR = 3_600_000

const Services = z.array(z.object({
  id: z.string(), type: z.string(), name: z.string(), appName: z.string(), status: z.string().nullish(),
  projectName: z.string(), environmentName: z.string().nullish(),
}))
type Service = z.infer<typeof Services>[number]

const Runs = z.array(z.object({ status: z.string().nullish(), createdAt: z.string() }))
type Run = z.infer<typeof Runs>[number]

const DbBackup = z.object({
  backupId: z.string(), schedule: z.string(), enabled: z.boolean().nullish(), database: z.string(), databaseType: z.string(), serviceName: z.string().nullish(),
  destination: z.object({ destinationId: z.string(), name: z.string() }).nullish(),
  deployments: Runs.nullish(),
})
type DbBackup = z.infer<typeof DbBackup>
const WithBackups = z.object({ backups: z.array(DbBackup).nullish(), composeFile: z.string().nullish() })
const VolumeBackups = z.array(z.object({
  volumeBackupId: z.string(), name: z.string(), volumeName: z.string(), cronExpression: z.string(), enabled: z.boolean().nullish(), destinationId: z.string(), serviceName: z.string().nullish(),
}))
const Files = z.array(z.object({ Path: z.string(), Size: z.number(), ModTime: z.string().nullish() }))
const Destinations = z.array(z.object({ destinationId: z.string(), destinationName: z.string() }))

/** Estado según el historial de ejecuciones. */
export function fromRuns(runs: Run[], enabled: boolean): Pick<ReadBackup, 'status' | 'lastAt' | 'lastOkAt' | 'lastError'> {
  const sorted = [...runs].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const last = sorted[0]
  const ok = sorted.find((r) => r.status === 'done')
  const at = (r?: Run) => (r ? new Date(r.createdAt) : null)
  const status = !enabled ? 'disabled' : !last ? 'never' : last.status === 'done' ? 'ok' : last.status === 'running' ? 'running' : 'error'
  return { status, lastAt: at(last), lastOkAt: at(ok), lastError: status === 'error' ? 'el motivo está en el registro de esa copia, en Dokploy' : null }
}

/** Que Dokploy diga «terminada» no basta: el fichero tiene que estar en el destino. */
export function checkFiles(b: ReadBackup, files: { size: number; at: Date | null }[]): ReadBackup {
  const last = [...files].sort((x, y) => (y.at?.getTime() ?? 0) - (x.at?.getTime() ?? 0))[0]
  if (b.status !== 'ok' || !b.lastOkAt) return { ...b, size: last?.size ?? null }
  if (!last) return { ...b, status: 'error', lastOkAt: null, lastError: `Dokploy la dio por buena, pero no hay ningún fichero en ${b.destination ?? 'el destino'}` }
  if (last.size === 0) return { ...b, status: 'error', size: 0, lastOkAt: null, lastError: 'el fichero de la copia está vacío' }
  if (last.at && b.lastOkAt.getTime() - last.at.getTime() > 6 * HOUR) return { ...b, status: 'error', size: last.size, lastOkAt: last.at, lastError: `Dokploy la dio por buena, pero el fichero no está en ${b.destination ?? 'el destino'}` }
  return { ...b, size: last.size }
}

const ENGINE = /(^|\/)(postgres|postgis|pgvector|timescaledb|mysql|mariadb|mongo|percona)[\w-]*(:|@|$)/i
/** Servicios de un compose que son bases de datos, por su imagen. */
export function composeDatabases(file: string | null | undefined) {
  if (!file) return []
  let doc: { services?: Record<string, { image?: unknown } | null> } | null
  try { doc = parse(file) } catch { return [] }
  return Object.entries(doc?.services ?? {}).flatMap(([name, s]) => {
    const m = typeof s?.image === 'string' && !/exporter|pgadmin|express/i.test(s.image) ? s.image.match(ENGINE) : null
    return m ? [{ name, engine: m[2].toLowerCase() }] : []
  })
}

const groupOf = (s: Service) => [s.projectName, s.environmentName && s.environmentName !== 'production' ? s.environmentName : null].filter(Boolean).join(' · ')
const namesOf = (s: Service) => [s.projectName, s.name]

const missing = (s: Service, id: string, name: string, engine: string, appName: string, why: string): ReadBackup =>
  ({ externalId: id, kind: 'database', name, engine, group: groupOf(s), names: namesOf(s), appName, status: 'missing', lastError: why })

/** Filas de un servicio de Dokploy: una por copia y, si una base de datos no tiene ninguna activa, otra que lo dice. */
export function databaseRows(s: Service, backups: DbBackup[], composeFile?: string | null): ReadBackup[] {
  const rows: ReadBackup[] = backups.map((b) => ({
    externalId: b.backupId, kind: 'database', name: s.type === 'compose' ? `${s.name} · ${b.serviceName ?? b.database}` : s.name,
    engine: b.databaseType, group: groupOf(s), names: namesOf(s), appName: s.type === 'compose' && b.serviceName ? `${s.appName}-${b.serviceName}` : s.appName,
    destination: b.destination?.name ?? null, schedule: b.schedule, ...fromRuns(b.deployments ?? [], b.enabled !== false),
  }))
  const why = (own: DbBackup[]) => (own.length ? 'Base de datos con el respaldo desactivado en Dokploy' : 'Base de datos sin respaldo en Dokploy')
  if (s.type === 'compose') {
    for (const db of composeDatabases(composeFile)) {
      const own = backups.filter((b) => b.serviceName === db.name)
      if (!own.some((b) => b.enabled !== false)) rows.push(missing(s, `service:${s.id}:${db.name}`, `${s.name} · ${db.name}`, db.engine, `${s.appName}-${db.name}`, why(own)))
    }
  } else if (s.status !== 'idle' && !backups.some((b) => b.enabled !== false)) {
    // «idle»: creada pero sin desplegar, o parada
    rows.push(missing(s, `service:${s.id}`, s.name, s.type, s.appName, why(backups)))
  }
  return rows
}

/** De cinco en cinco, para no cargar el panel. */
async function each<T, R>(items: T[], fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []
  for (let i = 0; i < items.length; i += 5) out.push(...await Promise.all(items.slice(i, i + 5).map(fn)))
  return out
}

/**
 * Último fichero de una copia, con un enlace de descarga que caduca a los 15 minutos. Dokploy solo necesita permiso de
 * lectura para darlo, y así Central no guarda las claves de sus almacenes.
 */
export async function latestDokployFile(src: BackupSource, backupId: string) {
  const files = await getJson('Dokploy', src, `/api/backup.listBackupFilesByBackupId?backupId=${encodeURIComponent(backupId)}`, Files, 60_000)
  const last = [...files].sort((a, b) => (b.ModTime ?? '').localeCompare(a.ModTime ?? ''))[0]
  if (!last) throw new Error('no hay ningún fichero en el destino')
  const { url } = await getJson('Dokploy', src, '/api/backup.getDownloadUrl', z.object({ url: z.url() }), 60_000, { backupId, fileName: last.Path })
  return { file: last.Path, size: last.Size, url }
}

export async function readDokploy(src: BackupSource): Promise<ReadBackup[]> {
  const get = <T>(path: string, schema: z.ZodType<T>, ms?: number) => getJson('Dokploy', src, `/api/${path}`, schema, ms)
  const q = encodeURIComponent
  const services = await get('overview.services', Services).catch((e) => {
    if (e instanceof SourceError && e.status === 404) throw new SourceError('Esta versión de Dokploy no tiene la lectura que usa Central: actualiza Dokploy')
    throw e
  })
  const destinations = new Map((await get('overview.backups', Destinations)).map((d) => [d.destinationId, d.destinationName]))

  const databases = (await each(services.filter((s) => s.type === 'compose' || (DB_TYPES as readonly string[]).includes(s.type)), async (s) => {
    const r = await get(`${s.type}.one?${s.type}Id=${q(s.id)}`, WithBackups)
    for (const b of r.backups ?? []) if (b.destination) destinations.set(b.destination.destinationId, b.destination.name)
    return databaseRows(s, r.backups ?? [], r.composeFile)
  })).flat()

  const checked = await each(databases, async (b) => {
    if (b.status === 'missing' || b.status === 'disabled' || b.status === 'never') return b
    // si no se puede mirar el destino (versión sin esta consulta o fallo puntual) se queda lo que dice Dokploy
    const files = await get(`backup.listBackupFilesByBackupId?backupId=${q(b.externalId)}`, Files, 60_000).catch(() => null)
    return files ? checkFiles(b, files.map((f) => ({ size: f.Size, at: f.ModTime ? new Date(f.ModTime) : null }))) : b
  })

  const volumes = (await each(services, async (s) => {
    const found = await get(`volumeBackups.list?id=${q(s.id)}&volumeBackupType=${q(s.type)}`, VolumeBackups)
    return Promise.all(found.map(async (v): Promise<ReadBackup> => ({
      externalId: `volume:${v.volumeBackupId}`, kind: 'volume', name: v.volumeName, group: groupOf(s), names: namesOf(s), appName: s.appName,
      destination: destinations.get(v.destinationId) ?? null, schedule: v.cronExpression,
      ...fromRuns(await get(`deployment.allByType?id=${q(v.volumeBackupId)}&type=volumeBackup`, Runs), v.enabled !== false),
      covers: { type: 'volume', volume: v.volumeName },
    })))
  })).flat()
  return [...checked, ...volumes]
}
