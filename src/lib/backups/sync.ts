/**
 * Lee las copias de Dokploy y Zerobyte (cada hora) y busca SQLite en los servidores (cada día), y lo guarda emparejado
 * con los servidores y proyectos que Central conoce. Solo lectura: no cambia nada en ninguno.
 */
import type { IntegrationConnection, Prisma } from '@/generated/prisma/client'
import { decryptJson } from '../crypto'
import { prisma } from '../prisma'
import { coveredBy, type Mount } from './coverage'
import { readDokploy } from './dokploy'
import { maxAgeMs } from './rules'
import { scanSqlite } from './sqlite'
import type { BackupSource, Covers, ReadBackup } from './types'
import { readZerobyte } from './zerobyte'

export const BACKUP_PROVIDERS = ['DOKPLOY', 'ZEROBYTE'] as const
export type BackupProvider = (typeof BACKUP_PROVIDERS)[number]
export const PROVIDER_LABEL: Record<BackupProvider, string> = { DOKPLOY: 'Dokploy', ZEROBYTE: 'Zerobyte' }
const DAY = 24 * 3_600_000

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '')

/** Proyecto de Central que se llama como alguno de los nombres; si hay dos, ninguno. */
export function projectByName(names: string[], projects: { id: string; name: string; slug: string }[]) {
  for (const n of names.map(norm).filter(Boolean)) {
    const found = projects.filter((p) => norm(p.name) === n || norm(p.slug) === n)
    if (found.length === 1) return found[0].id
  }
  return null
}

type Container = { name: string; serverId: string; projectService: { projectId: string } | null }
/** El contenedor de un servicio: «app» en Swarm; «app-servicio-1» o «app_servicio» en un compose. */
export function containerOf(appName: string | null | undefined, containers: Container[]) {
  if (!appName) return null
  const key = appName.replaceAll('_', '-')
  return containers.find((c) => { const n = c.name.replaceAll('_', '-'); return n === key || n === `${key}-1` }) ?? null
}

async function known() {
  const [containers, projects] = await Promise.all([
    prisma.serverContainer.findMany({ select: { name: true, serverId: true, projectService: { select: { projectId: true } } } }),
    prisma.project.findMany({ where: { excluded: false }, select: { id: true, name: true, slug: true } }),
  ])
  return { containers, projects }
}

async function readConnection(c: IntegrationConnection): Promise<ReadBackup[]> {
  const secret = decryptJson<Omit<BackupSource, 'url'>>(c.secret)
  if (!c.baseUrl || !secret?.apiKey) throw new Error('Falta la dirección o la clave de API')
  const src = { ...secret, url: c.baseUrl }
  return c.provider === 'DOKPLOY' ? readDokploy(src) : readZerobyte(src)
}

/** Guarda lo leído de un origen: lo que ya no está allí se quita. */
async function saveRows(connectionId: string, rows: ReadBackup[]) {
  const { containers, projects } = await known()
  const old = new Map((await prisma.backup.findMany({ where: { connectionId } })).map((b) => [b.externalId, b]))
  const ops: Prisma.PrismaPromise<unknown>[] = rows.map((r) => {
    const prev = old.get(r.externalId)
    const container = containerOf(r.appName, containers)
    const data = {
      kind: r.kind, name: r.name, engine: r.engine ?? null, group: r.group ?? null, appName: r.appName ?? null, destination: r.destination ?? null, schedule: r.schedule ?? null,
      status: r.status, lastAt: r.lastAt ?? null, lastError: r.lastError ?? null, size: r.size == null ? null : BigInt(Math.round(r.size)),
      // Dokploy solo guarda las últimas ejecuciones: si ya no queda ninguna buena, vale la que Central recuerda
      lastOkAt: r.lastOkAt ?? prev?.lastOkAt ?? null,
      covers: r.covers as Prisma.InputJsonValue | undefined, serverId: container?.serverId ?? null,
    }
    const projectId = prev?.projectManual ? prev.projectId : container?.projectService?.projectId ?? projectByName(r.names, projects)
    return prisma.backup.upsert({ where: { connectionId_externalId: { connectionId, externalId: r.externalId } }, create: { connectionId, externalId: r.externalId, ...data, projectId }, update: { ...data, projectId } })
  })
  await prisma.$transaction([...ops, prisma.backup.deleteMany({ where: { connectionId, externalId: { notIn: rows.map((r) => r.externalId) } } })])
}

/** Recalcula qué SQLite tienen copia, tras leer las copias o buscar ficheros. */
export async function refreshCoverage() {
  const [files, backups, servers] = await Promise.all([
    prisma.sqliteFile.findMany({ select: { id: true, serverId: true, path: true, volume: true, coveredBy: true } }),
    prisma.backup.findMany({ where: { kind: { in: ['volume', 'files'] } }, include: { connection: { select: { provider: true } } } }),
    prisma.server.findMany({ select: { id: true, host: true, knownIps: true, zerobyteMounts: true } }),
  ])
  const rows = backups.map((b) => ({
    label: `${PROVIDER_LABEL[b.connection.provider as BackupProvider]} · ${b.name}${b.destination ? ` (${b.destination})` : ''}`,
    volumeServerId: b.serverId, covers: b.covers as Covers | null,
    // programada y con alguna copia buena; si la última falla, de eso avisa la propia copia
    good: b.status !== 'disabled' && !!b.lastOkAt && maxAgeMs(b.schedule) !== null,
  }))
  const refs = servers.map((s) => ({ id: s.id, hosts: [s.host], zerobyteMounts: s.zerobyteMounts as Mount[] | null }))
  for (const f of files) {
    const by = coveredBy(f, rows, refs)
    if (by !== f.coveredBy) await prisma.sqliteFile.updateMany({ where: { id: f.id }, data: { coveredBy: by } })
  }
}

/** Lee los orígenes conectados (o solo uno) y devuelve cómo ha ido cada uno. */
export async function syncBackups(opts: { id?: string } = {}) {
  const conns = await prisma.integrationConnection.findMany({ where: { provider: { in: [...BACKUP_PROVIDERS] }, ...(opts.id ? { id: opts.id } : {}) } })
  const out: { name: string; count: number; error?: string }[] = []
  for (const c of conns) {
    try {
      const rows = await readConnection(c)
      await saveRows(c.id, rows)
      await prisma.integrationConnection.update({ where: { id: c.id }, data: { lastOkAt: new Date(), lastError: null } })
      out.push({ name: c.label, count: rows.length })
    } catch (e) {
      const error = (e as Error).message.slice(0, 300)
      await prisma.integrationConnection.updateMany({ where: { id: c.id }, data: { lastError: error } })
      out.push({ name: c.label, count: 0, error })
    }
  }
  await refreshCoverage()
  return out
}

/** Busca SQLite en los servidores a los que les toca (una vez al día), o en todos con `force`. */
export async function syncSqlite(opts: { force?: boolean } = {}) {
  const servers = await prisma.server.findMany({ where: opts.force ? {} : { OR: [{ sqliteAt: null }, { sqliteAt: { lt: new Date(Date.now() - DAY) } }] }, select: { id: true, name: true, host: true, sshPort: true, adminUser: true } })
  const out: { name: string; count: number; error?: string }[] = []
  if (!servers.length) return out
  const { containers } = await known()
  for (const s of servers) {
    const r = await scanSqlite(s)
    const now = new Date()
    if (!r.ok) {
      await prisma.server.updateMany({ where: { id: s.id }, data: { sqliteAt: now, sqliteError: r.error } })
      out.push({ name: s.name, count: 0, error: r.error })
      continue
    }
    const here = containers.filter((c) => c.serverId === s.id)
    await prisma.$transaction([
      ...r.files.map((f) => {
        const data = { volume: f.volume, container: f.container, size: BigInt(f.size), modifiedAt: f.modifiedAt, projectId: containerOf(f.container, here)?.projectService?.projectId ?? null }
        return prisma.sqliteFile.upsert({ where: { serverId_path: { serverId: s.id, path: f.path } }, create: { serverId: s.id, path: f.path, ...data }, update: data })
      }),
      prisma.sqliteFile.deleteMany({ where: { serverId: s.id, path: { notIn: r.files.map((f) => f.path) } } }),
      prisma.server.update({ where: { id: s.id }, data: { sqliteAt: now, sqliteError: null, zerobyteMounts: r.zerobyteMounts as unknown as Prisma.InputJsonValue } }),
    ])
    out.push({ name: s.name, count: r.files.length })
  }
  await refreshCoverage()
  return out
}
