/**
 * Volcar la base de datos de Central y restaurar volcados en un Postgres desechable: un servidor aparte, sin red, en
 * una carpeta temporal que se borra siempre. Nunca se restaura en el Postgres de Central.
 */
import { execFile, type ExecFileOptions } from 'node:child_process'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import pg from 'pg'

const run = promisify(execFile)
const MIN = 60_000
const TEMP = 'central-respaldo-'
/** La imagen de Docker trae Postgres 18, que lee volcados de versiones anteriores. */
const BIN = ['/usr/lib/postgresql/18/bin', '/opt/homebrew/opt/postgresql@18/bin'].find((d) => existsSync(d))
const bin = (name: string) => (BIN ? path.join(BIN, name) : name)
// sin el entorno de Central: ni el volcado ni el servidor desechable ven sus claves
const ENV = { PATH: process.env.PATH ?? '/usr/bin:/bin', LC_ALL: 'C.UTF-8' }

export class SkipTest extends Error {}

async function exec(file: string, args: string[], opts: ExecFileOptions = {}) {
  try {
    return await run(file, args, { env: ENV, timeout: 30 * MIN, maxBuffer: 8e6, ...opts } as ExecFileOptions)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('Faltan las herramientas de Postgres 18 en este equipo')
    throw e
  }
}

/** Carpeta temporal que se borra siempre. */
export async function withTemp<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), TEMP))
  try { return await fn(dir) } finally { await fs.rm(dir, { recursive: true, force: true }) }
}

/** Restos de una prueba que se cortó a medias (se apagó el equipo). Al arrancar no hay ninguna en marcha. */
export async function cleanTemp() {
  for (const name of await fs.readdir(os.tmpdir())) if (name.startsWith(TEMP)) await fs.rm(path.join(os.tmpdir(), name), { recursive: true, force: true })
}

export async function requireSpace(dir: string, bytes: number) {
  const { bavail, bsize } = await fs.statfs(dir)
  if (Number(bavail) * Number(bsize) < bytes) throw new SkipTest('no hay sitio en el disco de Central para restaurarla')
}

/** Filas de cada tabla de la base de datos. */
export async function countRows(client: pg.Client): Promise<Record<string, number>> {
  const { rows } = await client.query<{ name: string; ref: string }>(`
    SELECT n.nspname || '.' || c.relname AS name, format('%I.%I', n.nspname, c.relname) AS ref
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind = 'r' AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\\_%' ORDER BY 1`)
  const out: Record<string, number> = {}
  for (const t of rows) out[t.name] = Number((await client.query<{ n: string }>(`SELECT count(*) AS n FROM ${t.ref}`)).rows[0].n)
  return out
}

/** Los datos de conexión van por variables: en los argumentos se verían en la lista de procesos. */
function connectionEnv(raw: string) {
  const u = new URL(raw)
  return { ...ENV, PGHOST: u.hostname, PGPORT: u.port || '5432', PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: decodeURIComponent(u.pathname.slice(1)) }
}

/** Vuelca la base de datos de Central y cuenta sus filas en el mismo instante. */
export async function dumpCentral(file: string, url = process.env.DATABASE_URL ?? ''): Promise<Record<string, number>> {
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const { rows: [{ id }] } = await client.query<{ id: string }>('SELECT pg_export_snapshot() AS id')
    const counts = await countRows(client)
    try {
      await exec(bin('pg_dump'), ['-Fc', '--no-owner', '--no-acl', `--snapshot=${id}`, '-f', file], { env: connectionEnv(url) as unknown as NodeJS.ProcessEnv })
    } catch (e) {
      throw new Error(`No se pudo volcar la base de datos: ${firstError((e as { stderr?: string }).stderr) ?? (e as Error).message.split('\n')[0]}`)
    }
    return counts
  } finally { await client.end().catch(() => {}) }
}

/** Primera línea de error, sin los detalles: pueden llevar datos de las tablas. */
function firstError(stderr: unknown) {
  const line = String(stderr ?? '').split('\n').find((l) => /error:/i.test(l))
  return line ? line.replace(/^.*?error:\s*/i, '').replace(/^could not execute query:\s*ERROR:\s*/i, '').slice(0, 200) : null
}

/** Motivo de un pg_restore con errores: o no se puede probar aquí, o la copia está mal. */
export function restoreError(stderr: string): Error {
  const ext = /extension "([^"]+)" is not available/.exec(stderr)?.[1] ?? /could not access file "(?:\$libdir\/)?([^"]+)"/.exec(stderr)?.[1]
  if (ext) return new SkipTest(`usa la extensión «${ext}», que Central no trae`)
  if (/unsupported version/.test(stderr)) return new SkipTest('está hecha con una versión de Postgres más nueva que la de Central')
  if (/does not appear to be a valid archive|could not read from input file|end of file|corrupt/i.test(stderr)) return new Error('el fichero está dañado o incompleto')
  return new Error(firstError(stderr) ?? 'no se pudo restaurar')
}

export async function restoreInto(file: string, env: Record<string, string>) {
  try {
    await exec(bin('pg_restore'), ['--no-owner', '--no-acl', '-d', env.PGDATABASE, file], { env: env as unknown as NodeJS.ProcessEnv })
  } catch (e) {
    if (typeof (e as { stderr?: unknown }).stderr !== 'string') throw e
    if ((e as { killed?: boolean }).killed) throw new Error('la restauración tarda más de 30 minutos')
    throw restoreError((e as { stderr: string }).stderr)
  }
}
export const restoreCentral = (file: string, url = process.env.DATABASE_URL ?? '') => restoreInto(file, connectionEnv(url))

/** Restaura un volcado en un Postgres desechable y devuelve las filas de cada tabla. */
export async function tryRestore(file: string, dir: string): Promise<Record<string, number>> {
  // initdb y el servidor no funcionan como root: los lanza el usuario postgres, que no puede leer el resto
  const root = process.getuid?.() === 0
  const asPg = (name: string, args: string[]) => (root ? exec('/usr/sbin/runuser', ['-u', 'postgres', '--', bin(name), ...args], { cwd: '/' }) : exec(bin(name), args))
  const base = await fs.mkdtemp(path.join(dir, 'pg-'))
  if (root) {
    const ids = (await run('id', ['-u', 'postgres'])).stdout.trim()
    const gid = (await run('id', ['-g', 'postgres'])).stdout.trim()
    await fs.chmod(dir, 0o711)
    await fs.chown(base, Number(ids), Number(gid))
  }
  const data = path.join(base, 'data')
  await asPg('initdb', ['-D', data, '-U', 'postgres', '--auth=trust', '-E', 'UTF8', '--locale=C.UTF-8', '--no-sync'])
  const opts = `-k ${base} -c listen_addresses='' -c fsync=off -c full_page_writes=off -c synchronous_commit=off -c max_connections=10 -c max_parallel_maintenance_workers=0 -c max_parallel_workers_per_gather=0 -c autovacuum=off`
  try {
    await asPg('pg_ctl', ['-D', data, '-w', '-s', '-l', path.join(base, 'log'), '-o', opts, 'start'])
    const env = { ...ENV, PGHOST: base, PGUSER: 'postgres', PGDATABASE: 'postgres' }
    await restoreInto(file, env)
    const client = new pg.Client({ host: base, user: 'postgres', database: 'postgres' })
    await client.connect()
    try { return await countRows(client) } finally { await client.end() }
  } finally {
    await asPg('pg_ctl', ['-D', data, '-m', 'immediate', '-w', '-s', 'stop']).catch(() => {})
  }
}
