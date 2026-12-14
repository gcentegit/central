/**
 * Copia diaria de la base de datos de Central en cada almacén conectado: volcada, cifrada, subida y comprobada.
 * Lo que vale es lo que hay en el almacén: si alguien borra allí las copias, Central lo ve y hace otra.
 */
import path from 'node:path'
import type { IntegrationConnection, Prisma } from '@/generated/prisma/client'
import { decryptJson } from '../crypto'
import { prisma } from '../prisma'
import { PREFIX, backupKey, encryptFile, expired, fileDate, fileName } from './archive'
import { dumpCentral, withTemp } from './postgres'
import { STORE_PROVIDER } from './rules'
import { openStore, type Store } from './store'

const CENTRAL = 'central'
/** Algo menos de un día: se mira cada hora y así la copia no se va retrasando. */
const EVERY_MS = 23.5 * 3_600_000

export function storeOf(c: Pick<IntegrationConnection, 'baseUrl' | 'secret' | 'config'>): Store {
  const secret = decryptJson<Pick<Store, 'accessKeyId' | 'secretAccessKey'>>(c.secret)
  const { bucket, region } = (c.config ?? {}) as { bucket?: string; region?: string }
  if (!c.baseUrl || !secret?.accessKeyId || !bucket) throw new Error('Faltan datos del almacén: guárdalo otra vez en Ajustes')
  return { endpoint: c.baseUrl, region: region ?? 'us-east-1', bucket, ...secret }
}

export const latest = <T extends { key: string }>(files: T[]) => files.filter((f) => fileDate(f.key)).sort((a, b) => b.key.localeCompare(a.key))[0] as T | undefined

type Target = { c: IntegrationConnection; s: ReturnType<typeof openStore>; files: { key: string; size: number }[] }

function saveRow(c: IntegrationConnection, data: Omit<Prisma.BackupUncheckedUpdateInput, 'id'>) {
  const base = { kind: 'database', name: 'Central', engine: 'postgres', destination: c.label, schedule: '@daily' }
  return prisma.backup.upsert({
    where: { connectionId_externalId: { connectionId: c.id, externalId: CENTRAL } },
    create: { ...base, status: 'never', ...data, connectionId: c.id, externalId: CENTRAL } as Prisma.BackupUncheckedCreateInput,
    update: { ...base, ...data },
  })
}

/** Mira cada almacén y hace la copia en los que toca; con `force`, en todos. */
export async function backupCentral(opts: { force?: boolean; id?: string } = {}) {
  const conns = await prisma.integrationConnection.findMany({ where: { provider: STORE_PROVIDER, ...(opts.id ? { id: opts.id } : {}) } })
  const out: { id: string; name: string; done: boolean; error?: string }[] = []
  const due: Target[] = []
  for (const c of conns) {
    try {
      const s = openStore(storeOf(c))
      const files = await s.list(PREFIX)
      await prisma.integrationConnection.updateMany({ where: { id: c.id }, data: { lastOkAt: new Date(), lastError: null } })
      const last = latest(files)
      const at = last ? fileDate(last.key) : null
      if (opts.force || !at || Date.now() - at.getTime() > EVERY_MS) due.push({ c, s, files })
      else await saveRow(c, { status: 'ok', lastAt: at, lastOkAt: at, size: last!.size, file: last!.key, lastError: null })
    } catch (e) {
      const error = (e as Error).message.slice(0, 300)
      await prisma.integrationConnection.updateMany({ where: { id: c.id }, data: { lastError: error } })
      out.push({ id: c.id, name: c.label, done: false, error })
    }
  }
  if (!due.length) return out

  const fail = async ({ c, files }: Target, e: unknown) => {
    const error = (e as Error).message.slice(0, 300)
    const last = latest(files)
    await saveRow(c, { status: 'error', lastAt: new Date(), lastError: error, lastOkAt: last ? fileDate(last.key) : null, size: last?.size ?? null, file: last?.key ?? null })
    out.push({ id: c.id, name: c.label, done: false, error })
  }
  try {
    const key = backupKey()
    await withTemp(async (dir) => {
      const at = new Date()
      const name = fileName(at)
      const dump = path.join(dir, 'central.dump')
      const enc = `${dump}.enc`
      const manifest = await dumpCentral(dump)
      await encryptFile(dump, enc, key)
      for (const t of due) {
        try {
          await t.s.upload(name, enc)
          const size = Bun.file(enc).size
          await saveRow(t.c, { status: 'ok', lastAt: at, lastOkAt: fileDate(name), size, file: name, manifest, lastError: null })
          out.push({ id: t.c.id, name: t.c.label, done: true })
          // solo se borra lo viejo cuando la nueva ya está; si no se puede borrar, la copia sigue siendo buena
          for (const old of expired([...t.files.map((f) => f.key), name])) await t.s.remove(old).catch((e: Error) => console.error('respaldos:', t.c.label, e.message))
        } catch (e) { await fail(t, e) }
      }
    })
  } catch (e) {
    for (const t of due) if (!out.some((o) => o.id === t.c.id)) await fail(t, e)
  }
  return out
}
