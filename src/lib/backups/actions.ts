'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { decryptJson, encryptJson } from '../crypto'
import { prisma } from '../prisma'
import { requireSession } from '../session'
import { safeUrl } from './http'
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
