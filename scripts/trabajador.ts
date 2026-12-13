/**
 * Trabajador de Central: con Central en un servidor, hace lo que solo puede hacer el equipo que tiene las carpetas de
 * los proyectos (el VPS de desarrollo con systemd, trabajador-linux.sh; o un Mac con launchd, trabajador-mac.sh). Solo
 * sale hacia Central: cada pocos segundos avisa de que está vivo, recoge trabajos y devuelve el resultado.
 *
 * Seguridad: solo acepta los tipos de trabajo de `handlers`, valida cada dato con Zod y nunca ejecuta comandos ni
 * opciones que vengan de Central: el comando de Claude Code se construye en src/lib/claude-cli.ts con opciones fijas.
 * Si no puede escribir en sus carpetas (así lo instala trabajador-linux.sh), ni hace git fetch ni borra worktrees.
 *
 *   CENTRAL_URL=http://central:3099  CENTRAL_WORKER_TOKEN=…  CENTRAL_WORKER_ROOTS=/carpeta  bun run trabajador
 */
import { accessSync, constants, existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { z } from 'zod'
import { auditDir, OSV_BIN } from '../src/lib/audit'
import { runAssistant } from '../src/lib/claude-cli'
import { pathMap, scanRoots } from '../src/lib/scan-roots'
import { insideRoots } from '../src/lib/worker-routing'
import { worktreeOp } from '../src/lib/worktrees'

const BASE = (process.env.CENTRAL_URL ?? '').replace(/\/$/, '')
const TOKEN = process.env.CENTRAL_WORKER_TOKEN ?? ''
const EVERY_MS = 5000
const VERSION = '6'
const NAME = (process.env.CENTRAL_WORKER_NAME || os.hostname()).replace(/[^\w.-]/g, '-').slice(0, 60)
// una carpeta por presupuesto: Claude Code sigue la conversación (--resume) desde la misma carpeta
const WORK = path.join(os.homedir(), ...(process.platform === 'darwin' ? ['Library', 'Application Support', 'Central'] : ['.local', 'share', 'central']), 'quotes')
// carpetas que se dejan escanear; se deciden en este equipo, no en Central (separadas por «;»)
const ROOTS = (process.env.CENTRAL_WORKER_ROOTS ?? '').split(';').map((r) => r.trim()).filter((r) => path.isAbsolute(r))

const canWrite = (dir: string) => { try { accessSync(dir, constants.W_OK); return true } catch { return false } }
/** Las carpetas son solo de lectura para este trabajador. */
const readOnly = () => !ROOTS.some(canWrite)

/** Lo que este equipo puede hacer de verdad; Central no le entrega nada más. */
const jobTypes = () => [
  ...(ROOTS.length ? ['scan'] : []),
  ...(ROOTS.length && Bun.which(OSV_BIN) ? ['audit'] : []),
  ...(ROOTS.length && !readOnly() ? ['worktree'] : []),
  ...(Bun.which('claude') ? ['assistant'] : []),
]

if (!/^https?:\/\//.test(BASE) || TOKEN.length < 32) {
  console.error('Faltan CENTRAL_URL o CENTRAL_WORKER_TOKEN (32+ caracteres)')
  process.exit(1)
}

const api = (p: string, init: RequestInit = {}) =>
  fetch(`${BASE}${p}`, { ...init, headers: { ...init.headers, authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' } })
const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a)

const safeName = z.string().min(1).max(200).refine((n) => n === path.basename(n) && !n.startsWith('.'), 'Nombre de fichero no válido')
const Assistant = z.object({
  quoteId: z.string().regex(/^[\w-]{1,40}$/),
  run: z.object({
    system: z.string().max(40_000),
    fresh: z.string().max(200_000),
    resume: z.object({ sessionId: z.string().uuid(), prompt: z.string().max(200_000) }).optional(),
  }),
  files: z.array(safeName).max(20),
})

const Audit = z.object({ targets: z.array(z.object({ projectId: z.string().regex(/^[\w-]{1,40}$/), path: z.string().max(1000) })).max(2000) })
const Worktree = z.discriminatedUnion('action', [
  z.object({ action: z.literal('remove'), repo: z.string().max(1000), path: z.string().max(1000), localBranch: z.boolean().optional(), remoteBranch: z.boolean().optional() }),
  z.object({ action: z.literal('prune'), repo: z.string().max(1000) }),
])

const Scan = z.object({ fetch: z.enum(['none', 'active', 'all']), known: z.array(z.string().max(1000)).max(20_000) })

const handlers: Record<string, (payload: unknown) => Promise<unknown>> = {
  /**
   * Escaneo de las carpetas de CENTRAL_WORKER_ROOTS (nunca otras). De las rutas que conoce Central solo se dice si
   * siguen existiendo, y solo las que están dentro de esas carpetas.
   */
  async scan(payload) {
    const { fetch, known } = Scan.parse(payload)
    const roots = ROOTS.filter((r) => existsSync(r))
    if (!roots.length) throw new Error('El trabajador no encuentra ninguna de sus carpetas (CENTRAL_WORKER_ROOTS): ¿han cambiado de sitio o el disco no está conectado?')
    const projects = scanRoots(roots, pathMap(), log, readOnly() ? 'none' : fetch)
    // con solo lectura tampoco se ve lo de fuera de las carpetas: un worktree de otro sitio no es que falte, es que no se sabe
    if (readOnly()) for (const p of projects) p.locations = p.locations.filter((l) => !l.dir.missing || insideRoots(l.dir.fsPath, roots))
    return { roots, projects, existing: [...roots, ...known.filter((p) => insideRoots(p, roots) && existsSync(p))] }
  },

  /** Auditoría de dependencias (osv-scanner) de las carpetas de proyecto que estén dentro de CENTRAL_WORKER_ROOTS. */
  async audit(payload) {
    const { targets } = Audit.parse(payload)
    const results = []
    for (const t of targets.filter((x) => insideRoots(x.path, ROOTS) && existsSync(x.path))) {
      try { results.push({ projectId: t.projectId, findings: await auditDir(t.path) }) } catch (e) { results.push({ projectId: t.projectId, error: (e as Error).message }) }
    }
    return { results }
  },

  /** Borra un worktree fusionado o limpia los huérfanos, solo en repositorios dentro de CENTRAL_WORKER_ROOTS y sin forzar. */
  async worktree(payload) {
    const op = Worktree.parse(payload)
    if (!insideRoots(op.repo, ROOTS)) return { ok: false, error: 'Ese repositorio no está en las carpetas que este trabajador deja tocar' }
    return worktreeOp(op)
  },

  /** Una vuelta del asistente de presupuestos: baja los documentos nuevos a su carpeta y ejecuta Claude Code. */
  async assistant(payload) {
    const { quoteId, run, files } = Assistant.parse(payload)
    const dir = path.join(WORK, quoteId)
    await fs.mkdir(dir, { recursive: true })
    for (const name of files) {
      const r = await api(`/api/worker/files/${encodeURIComponent(quoteId)}/${encodeURIComponent(name)}`)
      if (!r.ok) throw new Error(`No se ha podido bajar «${name}» (${r.status})`)
      await fs.writeFile(path.join(dir, name), Buffer.from(await r.arrayBuffer()))
    }
    return runAssistant(run, dir)
  },
}

type Job = { id: string; type: string; payload: unknown }
const running = new Set<string>()

async function work(job: Job) {
  running.add(job.id)
  log('trabajo', job.type, job.id)
  let body: { result?: unknown; error?: string }
  try {
    const fn = handlers[job.type]
    body = fn ? { result: await fn(job.payload) } : { error: `Este trabajador no sabe hacer «${job.type}»; actualízalo` }
  } catch (e) {
    body = { error: (e instanceof z.ZodError ? 'Datos del trabajo no válidos' : (e as Error).message).slice(0, 1500) }
  }
  for (let i = 0; i < 5; i++) {
    const r = await api(`/api/worker/jobs/${encodeURIComponent(job.id)}`, { method: 'POST', body: JSON.stringify(body) }).catch(() => null)
    if (r?.ok) break
    await new Promise((res) => setTimeout(res, 3000 * (i + 1)))
  }
  log(body.error ? `error: ${body.error}` : 'hecho', job.id)
  running.delete(job.id)
}

// solo se apunta cuando cambia: con un latido cada 5 s, repetirlo llenaría el registro
let state = ''
const report = (now: string) => { if (now !== state) log(now); state = now }

async function beat() {
  try {
    const r = await api('/api/worker/beat', { method: 'POST', body: JSON.stringify({ name: NAME, hostname: os.hostname(), version: VERSION, roots: ROOTS, jobs: jobTypes() }), signal: AbortSignal.timeout(30_000) })
    if (r.status === 401) return report('token rechazado: revisa CENTRAL_WORKER_TOKEN')
    if (!r.ok) return report(`Central responde ${r.status}`)
    const { jobs } = (await r.json()) as { jobs: Job[] }
    report('conectado con Central')
    for (const j of jobs) if (!running.has(j.id)) void work(j)
  } catch (e) {
    report(`sin conexión con Central: ${(e as Error).message}`)
  }
}

log(`trabajador «${NAME}» para ${BASE}; sabe hacer: ${jobTypes().join(', ') || 'nada (revisa CENTRAL_WORKER_ROOTS)'}`)
await beat()
setInterval(beat, EVERY_MS)
