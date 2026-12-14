/**
 * Fichero de la copia de Central: nombre, cifrado y cuáles se conservan. Sin base de datos ni Next.
 * Formato: «CENTRAL1» + iv (12 bytes) + volcado cifrado con AES-256-GCM + etiqueta (16 bytes).
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import fs from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'

const MAGIC = Buffer.from('CENTRAL1')
const HEAD = MAGIC.length + 12
const TAG = 16
export const PREFIX = 'central/'
const NAME = /^central\/central-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z\.dump\.enc$/

/** Clave propia de las copias: 32 bytes en base64, distinta de la que cifra los secretos de la base de datos. */
export function backupKey(raw = process.env.CENTRAL_BACKUP_KEY): Buffer {
  if (!raw) throw new Error('Falta CENTRAL_BACKUP_KEY: sin ella Central no guarda copias')
  const k = Buffer.from(raw, 'base64')
  if (k.length !== 32) throw new Error('CENTRAL_BACKUP_KEY debe ser 32 bytes en base64 (openssl rand -base64 32)')
  if (raw === process.env.CENTRAL_ENCRYPTION_KEY) throw new Error('CENTRAL_BACKUP_KEY no puede ser igual que CENTRAL_ENCRYPTION_KEY')
  return k
}

export const fileName = (at: Date) => `${PREFIX}central-${at.toISOString().replace(/[-:]|\.\d+/g, '')}.dump.enc`

/** Fecha de una copia según su nombre; null si el fichero no es una copia de Central. */
export function fileDate(key: string): Date | null {
  const m = NAME.exec(key)
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])) : null
}

export async function encryptFile(from: string, to: string, key = backupKey()) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const out = createWriteStream(to, { mode: 0o600 })
  await pipeline(createReadStream(from), async function* (source) {
    yield Buffer.concat([MAGIC, iv])
    for await (const chunk of source) yield cipher.update(chunk)
    yield cipher.final()
    yield cipher.getAuthTag()
  }, out)
}

/** Descifra y comprueba que nadie lo ha cambiado ni está a medias; si falla, no deja nada escrito. */
export async function decryptFile(from: string, to: string, key = backupKey()) {
  const { size } = await fs.stat(from)
  const f = await fs.open(from)
  const head = Buffer.alloc(HEAD)
  const tag = Buffer.alloc(TAG)
  try {
    if (size <= HEAD + TAG) throw new Error('El fichero no es una copia de Central o está incompleto')
    await f.read(head, 0, HEAD, 0)
    await f.read(tag, 0, TAG, size - TAG)
  } finally { await f.close() }
  if (!head.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('El fichero no es una copia de Central o está incompleto')
  const d = createDecipheriv('aes-256-gcm', key, head.subarray(MAGIC.length))
  d.setAuthTag(tag)
  try {
    await pipeline(createReadStream(from, { start: HEAD, end: size - TAG - 1 }), d, createWriteStream(to, { mode: 0o600 }))
  } catch (e) {
    await fs.rm(to, { force: true })
    if ((e as NodeJS.ErrnoException).code === 'ENOSPC') throw new Error('No hay sitio en el disco para descifrar la copia')
    throw new Error('La copia no se puede descifrar: está dañada o CENTRAL_BACKUP_KEY no es la clave con la que se hizo')
  }
}

/** Lunes de la semana, para agrupar por semanas. */
const week = (d: Date) => Math.floor((d.getTime() / 86_400_000 + 3) / 7)

/**
 * Copias que sobran: se queda la más nueva de cada uno de los últimos 7 días, 4 semanas y 6 meses con copia. Cuenta
 * las copias que hay, no los días pasados: si dejan de hacerse copias, no se borran las viejas.
 */
export function expired(keys: string[]): string[] {
  const all = keys.flatMap((key) => { const at = fileDate(key); return at ? [{ key, at }] : [] }).sort((a, b) => b.at.getTime() - a.at.getTime())
  const keep = new Set<string>()
  const rules: [number, (d: Date) => string | number][] = [[7, (d) => d.toISOString().slice(0, 10)], [4, week], [6, (d) => d.toISOString().slice(0, 7)]]
  for (const [n, group] of rules) {
    const seen = new Set<string | number>()
    for (const { key, at } of all) {
      const g = group(at)
      if (seen.has(g)) continue
      if (seen.size === n) break
      seen.add(g)
      keep.add(key)
    }
  }
  return all.filter((x) => !keep.has(x.key)).map((x) => x.key)
}
