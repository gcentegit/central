'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { decryptJson, encryptJson } from '../crypto'
import { prisma } from '../prisma'
import { requireSession } from '../session'
import { PREFIX } from './archive'
import { backupCentral, storeOf } from './central'
import { safeUrl } from './http'
import { testBackup } from './restore-test'
import { STORE_PROVIDER } from './rules'
import { openStore } from './store'
import { BACKUP_PROVIDERS, PROVIDER_LABEL, syncBackups, syncSqlite } from './sync'
import type { BackupSource } from './types'

const Id = z.string().min(1).max(40)
const refresh = () => revalidatePath('/', 'layout')

const ConnectionForm = z.object({
  provider: z.enum(BACKUP_PROVIDERS),
  url: z.string().trim().url(),
  apiKey: z.string().trim().max(500).optional(),
  cfId: z.string().trim().max(200).optional(),
  cfSecret: z.string().trim().max(200).optional(),
})

/** Guarda la conexión con Dokploy o Zerobyte (claves cifradas; vacías = no cambiar) y la prueba leyendo las copias. */
export async function saveBackupConnection(form: FormData) {
  await requireSession()
  const parsed = ConnectionForm.safeParse(Object.fromEntries(form))
  if (!parsed.success) return { error: 'Revisa la dirección: tiene que empezar por https://' }
  const d = parsed.data
  if (!safeUrl(d.url)) return { error: 'Usa una dirección https://: sin cifrar, la clave viajaría a la vista por Internet' }
  const url = new URL(d.url)
  const baseUrl = `${url.origin}${url.pathname.replace(/\/+$/, '').replace(/\/api(\/v1)?$/, '')}`
  const existing = await prisma.integrationConnection.findFirst({ where: { provider: d.provider } })
  // al cambiar de servidor hay que volver a escribir la clave: la guardada no se manda a otro sitio
  const same = existing?.baseUrl === baseUrl
  const old = same ? decryptJson<Omit<BackupSource, 'url'>>(existing?.secret) : null
  const secret = { apiKey: d.apiKey || old?.apiKey, cfId: d.cfId || old?.cfId, cfSecret: d.cfSecret || old?.cfSecret }
  if (!secret.apiKey) return { error: existing && !same ? 'Has cambiado la dirección: escribe también la clave de API' : 'Falta la clave de API' }
  if (!secret.cfId !== !secret.cfSecret) return { error: 'El token de servicio de Cloudflare tiene dos partes: escribe las dos' }
  const data = { provider: d.provider, label: PROVIDER_LABEL[d.provider], baseUrl, secret: encryptJson(secret), config: { access: !!secret.cfId }, lastError: null, ...(same ? {} : { lastOkAt: null }) }
  const c = existing ? await prisma.integrationConnection.update({ where: { id: existing.id }, data }) : await prisma.integrationConnection.create({ data })
  const [r] = await syncBackups({ id: c.id })
  refresh()
  if (r?.error) return { error: `Guardada, pero no se puede leer: ${r.error}` }
}

export async function removeBackupConnection(form: FormData) {
  await requireSession()
  await prisma.integrationConnection.deleteMany({ where: { id: Id.parse(form.get('id')), provider: { in: [...BACKUP_PROVIDERS] } } })
  await (await import('./sync')).refreshCoverage()
  refresh()
}

export async function readBackupsNow() {
  await requireSession()
  const bad = (await syncBackups()).filter((r) => r.error)
  refresh()
  if (bad.length) return { error: bad.map((r) => `${r.name}: ${r.error}`).join(' · ') }
}

/** Un servidor que acaba de rechazar la clave se salta cinco minutos, para no provocar un bloqueo. */
export async function scanSqliteNow() {
  await requireSession()
  const recent = await prisma.server.findFirst({ where: { sqliteError: 'autenticacion', sqliteAt: { gt: new Date(Date.now() - 5 * 60_000) } }, select: { name: true } })
  if (recent) return { error: `${recent.name} acaba de rechazar a Central: espera cinco minutos para no provocar un bloqueo` }
  const bad = (await syncSqlite({ force: true })).filter((r) => r.error)
  refresh()
  if (bad.length) return { error: bad.map((r) => `${r.name}: ${r.error}`).join(' · ') }
}

export async function setBackupProject(form: FormData) {
  await requireSession()
  const id = Id.parse(form.get('id'))
  const projectId = z.string().max(40).parse(form.get('value') ?? '') || null
  await prisma.backup.update({ where: { id }, data: { projectId, projectManual: true } })
  refresh()
}

export async function setSqliteIgnored(form: FormData) {
  await requireSession()
  const id = Id.parse(form.get('id'))
  await prisma.sqliteFile.update({ where: { id }, data: { ignoredAt: form.get('ignore') === '1' ? new Date() : null } })
  refresh()
}

const StoreForm = z.object({
  id: z.string().max(40).optional(),
  label: z.string().trim().min(1).max(60),
  url: z.string().trim().url(),
  bucket: z.string().trim().regex(/^[a-z0-9][a-z0-9._-]{1,62}$/i),
  region: z.string().trim().max(40).optional(),
  accessKeyId: z.string().trim().max(300).optional(),
  secretAccessKey: z.string().trim().max(300).optional(),
})

/** Guarda un almacén para la copia de Central (claves cifradas; vacías = no cambiar) solo si deja escribir, leer y borrar. */
export async function saveBackupStore(form: FormData) {
  await requireSession()
  const parsed = StoreForm.safeParse(Object.fromEntries(form))
  if (!parsed.success) return { error: 'Revisa los datos: la dirección empieza por http y el bucket solo lleva letras, números, puntos y guiones' }
  const d = parsed.data
  if (!safeUrl(d.url)) return { error: 'Usa una dirección https://, o la de tu red local: por Internet sin cifrar se vería lo que se envía' }
  const baseUrl = new URL(d.url).origin
  const existing = d.id ? await prisma.integrationConnection.findFirst({ where: { id: d.id, provider: STORE_PROVIDER } }) : null
  if (d.id && !existing) return { error: 'Ese almacén ya no existe: recarga la página' }
  // al cambiar de servidor hay que volver a escribir las claves: las guardadas no se mandan a otro sitio
  const same = existing?.baseUrl === baseUrl
  const old = same ? decryptJson<{ accessKeyId: string; secretAccessKey: string }>(existing?.secret) : null
  const secret = { accessKeyId: d.accessKeyId || old?.accessKeyId, secretAccessKey: d.secretAccessKey || old?.secretAccessKey }
  if (!secret.accessKeyId || !secret.secretAccessKey) return { error: existing && !same ? 'Has cambiado la dirección: escribe también las dos claves' : 'Faltan la clave de acceso o la secreta' }
  const region = d.region || (baseUrl.endsWith('.r2.cloudflarestorage.com') ? 'auto' : 'us-east-1')
  const data = { provider: STORE_PROVIDER, label: d.label, baseUrl, secret: encryptJson(secret), config: { bucket: d.bucket, region }, lastError: null, lastOkAt: new Date() }
  try { await openStore(storeOf(data)).check(PREFIX) } catch (e) { return { error: `No se ha guardado. ${(e as Error).message}` } }
  if (existing) await prisma.integrationConnection.update({ where: { id: existing.id }, data })
  else await prisma.integrationConnection.create({ data })
  refresh()
}

/** Central deja de usar el almacén; las copias que ya hay se quedan. */
export async function removeBackupStore(form: FormData) {
  await requireSession()
  await prisma.integrationConnection.deleteMany({ where: { id: Id.parse(form.get('id')), provider: STORE_PROVIDER } })
  refresh()
}

export async function backupCentralNow() {
  await requireSession()
  const bad = (await backupCentral({ force: true })).filter((r) => r.error)
  refresh()
  if (bad.length) return { error: bad.map((r) => `${r.name}: ${r.error}`).join(' · ') }
}

export async function testBackupNow(form: FormData) {
  await requireSession()
  const r = await testBackup(Id.parse(form.get('id')))
  refresh()
  if (!r) return { error: 'Esa copia no se puede probar' }
  if (r.error) return { error: r.status === 'skipped' ? `No se puede probar: ${r.error}` : `No pasa la prueba: ${r.error}` }
}
