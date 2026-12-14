/**
 * Prueba semanal de las copias: se baja la última, se restaura en un Postgres desechable y se mira qué trae. Las de
 * Central se comparan tabla a tabla con lo que había al hacerlas; las de Dokploy tienen que traer tablas con filas.
 */
import { createReadStream, createWriteStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGunzip } from 'node:zlib'
import type { Backup, IntegrationConnection, Prisma } from '@/generated/prisma/client'
import { decryptJson } from '../crypto'
import { prisma } from '../prisma'
import { PREFIX, decryptFile } from './archive'
import { latest, storeOf } from './central'
import { latestDokployFile } from './dokploy'
import { safeUrl } from './http'
import { SkipTest, requireSpace, tryRestore, withTemp } from './postgres'
import { STORE_PROVIDER } from './rules'
import { openStore } from './store'
import type { BackupSource } from './types'

const DAY = 24 * 3_600_000
type Row = Backup & { connection: IntegrationConnection }
type Counts = Record<string, number>

/** Solo se prueban bases de datos Postgres con alguna copia hecha. */
export const TESTABLE = {
  kind: 'database', engine: 'postgres', lastOkAt: { not: null }, status: { notIn: ['missing', 'disabled'] }, connection: { provider: { in: [STORE_PROVIDER, 'DOKPLOY'] } },
} satisfies Prisma.BackupWhereInput

/** Tablas que no traen lo que tenían al hacer la copia. */
export function missingRows(expected: Counts, got: Counts) {
  return Object.keys(expected).filter((t) => got[t] !== expected[t])
}

const unreachable = (e: Error): never => { throw new SkipTest(e.message) }

async function fetchCentral(b: Row, dir: string) {
  const store = openStore(storeOf(b.connection))
  // sin almacén no se sabe si la copia es buena: de la caída avisa la propia conexión
  const last = latest(await store.list(PREFIX).catch(unreachable))
  if (!last) throw new Error('no queda ninguna copia en el almacén')
  await requireSpace(dir, last.size * 12)
  const enc = path.join(dir, 'copia.enc')
  const dump = path.join(dir, 'copia.dump')
  await store.download(last.key, enc).catch(unreachable)
  await decryptFile(enc, dump)
  await fs.rm(enc)
  return { dump, file: last.key }
}

async function fetchDokploy(b: Row, dir: string) {
  const secret = decryptJson<Omit<BackupSource, 'url'>>(b.connection.secret)
  if (!b.connection.baseUrl || !secret) throw new Error('falta la conexión con Dokploy')
  const last = await latestDokployFile({ ...secret, url: b.connection.baseUrl }, b.externalId)
  if (last.file.endsWith('.bin')) throw new SkipTest('Dokploy la guarda cifrada y Central no tiene esa clave')
  await requireSpace(dir, last.size * 12)
  const dump = path.join(dir, 'copia.dump')
  // el enlace lleva una firma que da acceso al fichero: no sale en ningún error
  if (!safeUrl(last.url)) throw new SkipTest('el enlace de descarga va sin cifrar por Internet')
  let res: Response
  try { res = await fetch(last.url, { redirect: 'error', signal: AbortSignal.timeout(30 * 60_000) }) } catch { throw new SkipTest(`Central no llega a ${new URL(last.url).hostname} para bajarla`) }
  if (!res.ok || !res.body) throw new Error(`${new URL(last.url).hostname} respondió con el error ${res.status} al bajarla`)
  const { bavail, bsize } = await fs.statfs(dir)
  let room = Number(bavail) * Number(bsize) / 3
  const limit = new Transform({ transform(chunk: Buffer, _, cb) { room -= chunk.length; cb(room < 0 ? new SkipTest('no hay sitio en el disco de Central para restaurarla') : null, chunk) } })
  try {
    await pipeline(Readable.fromWeb(res.body as never), createGunzip(), limit, createWriteStream(dump, { mode: 0o600 }))
  } catch (e) { throw e instanceof SkipTest ? e : new Error('el fichero está dañado o incompleto') }
  const head: Buffer[] = []
  for await (const c of createReadStream(dump, { end: 4 })) head.push(c as Buffer)
  if (Buffer.concat(head).toString() !== 'PGDMP') throw new Error('el fichero no es un volcado de Postgres')
  return { dump, file: last.file }
}

/** Prueba una copia y guarda el resultado. */
export async function testBackup(id: string) {
  const b = await prisma.backup.findFirst({ where: { ...TESTABLE, id }, include: { connection: true } })
  if (!b) return null
  const start = Date.now()
  let data: Pick<Prisma.BackupUncheckedUpdateManyInput, 'testStatus' | 'testError' | 'testInfo'>
  try {
    data = await withTemp(async (dir) => {
      const own = b.connection.provider === STORE_PROVIDER
      const { dump, file } = own ? await fetchCentral(b, dir) : await fetchDokploy(b, dir)
      const got = await tryRestore(dump, dir)
      const tables = Object.keys(got).length
      const rows = Object.values(got).reduce((a, n) => a + n, 0)
      if (!tables) throw new Error('se restaura, pero no trae ninguna tabla')
      if (!rows) throw new Error('se restaura, pero todas las tablas están vacías')
      if (own && b.file === file && b.manifest) {
        const bad = missingRows(b.manifest as Counts, got)
        if (bad.length) throw new Error(`no trae todas las filas en ${bad.slice(0, 3).join(', ')}${bad.length > 3 ? ` y ${bad.length - 3} más` : ''}`)
      }
      return { testStatus: 'ok', testError: null, testInfo: { file, tables, rows } }
    })
  } catch (e) {
    data = { testStatus: e instanceof SkipTest ? 'skipped' : 'error', testError: (e as Error).message.slice(0, 300) }
  }
  await prisma.backup.updateMany({ where: { id }, data: { ...data, testedAt: new Date(), testMs: Date.now() - start } })
  return { name: `${b.connection.label} · ${b.name}`, status: data.testStatus as string, error: data.testError as string | null }
}

/** Las que llevan una semana sin probarse, de una en una; si la última no salió bien, al día siguiente. */
export async function testDueBackups() {
  const due = await prisma.backup.findMany({
    where: { ...TESTABLE, OR: [{ testedAt: null }, { testedAt: { lt: new Date(Date.now() - 7 * DAY) } }, { testStatus: { not: 'ok' }, testedAt: { lt: new Date(Date.now() - DAY) } }] },
    select: { id: true }, orderBy: { testedAt: { sort: 'asc', nulls: 'first' } },
  })
  const out: NonNullable<Awaited<ReturnType<typeof testBackup>>>[] = []
  for (const { id } of due) { const r = await testBackup(id); if (r) out.push(r) }
  return out
}
