/**
 * Cola de trabajos para los trabajadores (scripts/trabajador.ts). Con Central en producción (`CENTRAL_RUNTIME=production`),
 * lo que necesita las carpetas de los proyectos se encola aquí; cada trabajador pregunta (solo salen conexiones de su
 * equipo), recoge lo que sabe hacer y devuelve el resultado. En modo local no se usa: todo se ejecuta directamente.
 */
import { timingSafeEqual } from 'node:crypto'
import type { Prisma } from '@/generated/prisma/client'
import { prisma } from './prisma'
import { insideRoots, JOB_TYPES, pickWorker, type JobType } from './worker-routing'

export const isRemote = () => process.env.CENTRAL_RUNTIME === 'production'
const ONLINE_MS = 60_000
const STALE_MS = 15 * 60_000
const SCAN_EVERY_MS = 60 * 60_000
const AUDIT_CHECK_MS = 10 * 60_000
const FORGET_MS = 30 * 24 * 60 * 60_000

/** Las fechas viajan como texto en el JSON del trabajador: se vuelven a convertir en fechas al importar. */
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/
export function revive(v: unknown): unknown {
  if (typeof v === 'string') return ISO.test(v) ? new Date(v) : v
  if (Array.isArray(v)) return v.map(revive)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, revive(x)]))
  return v
}

/** Trabajadores conocidos, con los conectados (han dado señales en el último minuto) primero. */
export async function listWorkers() {
  const beats = await prisma.workerBeat.findMany({ orderBy: { id: 'asc' } })
  return beats.map((b) => ({ ...b, online: Date.now() - b.lastSeenAt.getTime() < ONLINE_MS })).sort((a, b) => Number(b.online) - Number(a.online))
}

/** Trabajador al que le toca un trabajo (ver worker-routing.ts), o null si ninguno puede hacerlo. */
export const workerFor = async (type: JobType, path?: string) => pickWorker(await listWorkers(), type, path)

/** Pide un escaneo a un trabajador con las carpetas suyas que Central conoce, para que diga cuáles siguen existiendo. */
async function enqueueScanFor(w: { id: string; roots: string[] }, fetch: 'none' | 'active' | 'all') {
  const busy = await prisma.workerJob.count({ where: { type: 'scan', worker: w.id, status: { in: ['pending', 'running'] } } })
  if (busy) return
  const known = (await prisma.projectLocation.findMany({ select: { path: true } })).map((l) => l.path).filter((p) => insideRoots(p, w.roots))
  await enqueue('scan', { fetch, known }, w.id)
}

/** Pide un escaneo a cada trabajador que sabe escanear. Devuelve cuántos hay. */
export async function enqueueScan(fetch: 'none' | 'active' | 'all' = 'active') {
  const able = (await listWorkers()).filter((w) => w.jobs.includes('scan'))
  for (const w of able) await enqueueScanFor(w, fetch)
  return able.length
}

export function workerAuthorized(req: Request) {
  const token = process.env.CENTRAL_WORKER_TOKEN ?? ''
  const got = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  return token.length >= 32 && got.length === token.length && timingSafeEqual(Buffer.from(got), Buffer.from(token))
}

/** `worker`: solo para ese trabajador; sin él, lo recoge cualquiera que sepa hacerlo. */
export async function enqueue(type: JobType, payload: Prisma.InputJsonValue, worker?: string) {
  return prisma.workerJob.create({ data: { type, payload, worker } })
}

/** Trabajos pendientes de un tipo cuyo `payload[key]` vale `value` (p. ej. los del asistente de un presupuesto). */
export function pendingFor(type: JobType, key: string, value: string) {
  return prisma.workerJob.findMany({ where: { type, status: { in: ['pending', 'running'] }, payload: { path: [key], equals: value } }, orderBy: { createdAt: 'asc' } })
}

type Beat = { name: string; hostname?: string; version?: string; roots: string[]; jobs: string[] }

/** Olvida a los trabajadores que llevan un mes sin aparecer y cierra lo que esperaba por ellos. */
async function forgetOld(now: Date) {
  const old = (await prisma.workerBeat.findMany({ where: { lastSeenAt: { lt: new Date(now.getTime() - FORGET_MS) } }, select: { id: true } })).map((w) => w.id)
  if (!old.length) return
  const waiting = await prisma.workerJob.findMany({ where: { status: 'pending', worker: { in: old } }, select: { id: true } })
  for (const j of waiting) await finishJob(j.id, { error: 'Su trabajador ya no existe' })
  await prisma.workerBeat.deleteMany({ where: { id: { in: old } } })
}

/** Latido de un trabajador: apunta que está vivo, da por fallidos los trabajos colgados y le entrega los que sabe hacer. */
export async function beatAndClaim({ name, ...info }: Beat, limit = 3) {
  const now = new Date()
  const me = await prisma.workerBeat.upsert({ where: { id: name }, update: { lastSeenAt: now, ...info }, create: { id: name, lastSeenAt: now, ...info } })
  const stale = await prisma.workerJob.findMany({ where: { status: 'running', startedAt: { lt: new Date(now.getTime() - STALE_MS) } }, select: { id: true } })
  for (const j of stale) await finishJob(j.id, { error: 'El trabajador no ha terminado el trabajo a tiempo' })
  await forgetOld(now)
  const last = async (type: JobType) => (await prisma.workerJob.findFirst({ where: { type, worker: me.id }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }))?.createdAt.getTime() ?? 0
  // escaneo cada hora mientras esté conectado
  if (me.jobs.includes('scan') && now.getTime() - (await last('scan')) > SCAN_EVERY_MS) await enqueueScanFor(me, 'active')
  // dependencias de los proyectos de sus carpetas: cada uno una vez al día, y los nuevos en cuanto aparecen
  if (me.jobs.includes('audit') && now.getTime() - (await last('audit')) > AUDIT_CHECK_MS) {
    const { developmentTargets } = await import('./audit-import')
    const targets = (await developmentTargets({ due: true })).filter((t) => insideRoots(t.path, me.roots)).map(({ projectId, path }) => ({ projectId, path }))
    const busy = await prisma.workerJob.count({ where: { type: 'audit', worker: me.id, status: { in: ['pending', 'running'] } } })
    if (targets.length && !busy) await enqueue('audit', { targets }, me.id)
  }
  const pending = await prisma.workerJob.findMany({
    where: { status: 'pending', type: { in: me.jobs }, OR: [{ worker: me.id }, { worker: null }] },
    orderBy: { createdAt: 'asc' }, take: limit,
  })
  const claimed = []
  for (const j of pending) {
    // solo uno se lo queda aunque haya dos trabajadores a la vez
    const r = await prisma.workerJob.updateMany({ where: { id: j.id, status: 'pending' }, data: { status: 'running', startedAt: now, attempts: { increment: 1 } } })
    if (r.count) claimed.push({ id: j.id, type: j.type, payload: j.payload })
  }
  return claimed
}

type Done = { result?: unknown; error?: string }

/**
 * Qué hace Central con el resultado de cada tipo de trabajo. Si un manejador devuelve algo, se guarda eso en lugar del
 * resultado.
 */
const handlers: Partial<Record<JobType, (payload: Prisma.JsonValue, done: Done) => Promise<unknown>>> = {
  assistant: async (payload, done) => {
    const { quoteId } = payload as { quoteId: string }
    const { finishAssistant } = await import('./quote-ai')
    const fail = (msg: string) => prisma.quoteMessage.create({ data: { quoteId, role: 'assistant', content: msg, error: true } })
    if (done.error) { await fail(done.error); return }
    // una respuesta inválida también se ve en el chat, no solo en la cola
    try { await finishAssistant(quoteId, done.result as import('./claude-cli').CliResult) } catch (e) { await fail((e as Error).message); throw e }
  },
  scan: async (_payload, done) => {
    if (done.error) return
    const { roots, projects, existing } = revive(done.result) as { roots: string[]; projects: import('./scanner').ScannedProject[]; existing: string[] }
    const { importProjects, pathMap } = await import('./scan-import')
    const there = new Set(existing)
    await importProjects(projects, roots, pathMap(), () => {}, (p) => there.has(p))
    // estado de los repositorios en GitHub/GitLab con el token de Ajustes (en producción no hay sesión de gh)
    await (await import('./repo-sync')).syncRepos({ activeOnly: true }).catch(() => {})
  },
  audit: async (payload, done) => {
    const { targets } = payload as { targets: { projectId: string; path: string }[] }
    const { results } = (done.error ? { results: [] } : done.result) as { results: ({ projectId: string; findings: import('./audit').Finding[] } | { projectId: string; error: string })[] }
    const { importAudit, saveAudit } = await import('./audit-import')
    const byId = new Map(results.map((r) => [r.projectId, r]))
    const known = new Set((await prisma.project.findMany({ where: { id: { in: targets.map((t) => t.projectId) } }, select: { id: true } })).map((p) => p.id))
    for (const t of targets) {
      if (!known.has(t.projectId)) continue
      const r = byId.get(t.projectId)
      if (done.error) await importAudit(t.projectId, 'development', { error: done.error })
      // sin resultado: la carpeta no está ahora (disco desconectado); se apunta el intento para no repetirlo sin parar
      else if (!r) await saveAudit(t.projectId, 'development')
      else await importAudit(t.projectId, 'development', 'error' in r ? { error: r.error } : { findings: r.findings, source: t.path })
    }
    await (await import('./kuma-push')).pushSecurity().catch(() => null)
  },
  worktree: async (payload, done) => {
    if (done.error) return
    const r = done.result as { ok: boolean; error?: string; notes?: string[] }
    if (!r.ok) throw new Error(r.error ?? 'No se pudo')
    const p = payload as { action: 'remove' | 'prune'; locationId?: string; projectId?: string }
    if (p.action === 'remove' && p.locationId) await prisma.projectLocation.deleteMany({ where: { id: p.locationId } })
    // el worktree ya está borrado: lo que no se pudo con las ramas queda como error del trabajo para verlo
    if (r.notes?.length) throw new Error(`Worktree borrado. ${r.notes.join('. ')}`)
    if (p.action === 'prune' && p.projectId) await prisma.projectLocation.deleteMany({ where: { projectId: p.projectId, missing: true } })
  },
}

export async function finishJob(id: string, done: Done) {
  const job = await prisma.workerJob.findUnique({ where: { id } })
  if (!job || job.status === 'done' || job.status === 'error') return
  let error = done.error ?? null
  let result = done.result
  try {
    const kept = await handlers[job.type as JobType]?.(job.payload, done)
    if (kept !== undefined) result = kept
  } catch (e) { error = (e as Error).message }
  await prisma.workerJob.update({
    where: { id },
    data: { status: error ? 'error' : 'done', error, result: error ? undefined : (result as Prisma.InputJsonValue | undefined), finishedAt: new Date() },
  })
}
