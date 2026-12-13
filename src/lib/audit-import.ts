/**
 * Guarda el resultado de la auditoría de dependencias y decide qué avisa: lo que entra en Pendientes y pone en rojo
 * el monitor «dependencias» de Uptime Kuma (el criterio, ALERT_WHERE, vive en completeness.ts con el resto de avisos).
 * Hay dos ámbitos con su propio resultado: producción (clon del repositorio, audit-production.ts) y desarrollo (la carpeta).
 */
import type { Prisma } from '@/generated/prisma/client'
import { compareVersions, type Finding } from './audit'
import { auditDue, SCOPES, type Scope } from './audit-scopes'
import { prisma } from './prisma'

const LIVE = { excluded: false, goneAt: null, status: { not: 'ARCHIVED' } } satisfies Prisma.ProjectWhereInput

/** Proyectos que están en producción. */
export const PRODUCTION_WHERE = {
  ...LIVE, OR: [{ deployStatus: 'PRODUCTION' }, { environments: { has: 'production' } }, { services: { some: { environment: 'production' } } }],
} satisfies Prisma.ProjectWhereInput

/** Proyectos con carpeta de trabajo en algún equipo. */
const DEVELOPMENT_WHERE = { ...LIVE, locations: { some: { kind: 'MAIN', missing: false } } } satisfies Prisma.ProjectWhereInput

const WHERE: Record<Scope, Prisma.ProjectWhereInput> = { production: PRODUCTION_WHERE, development: DEVELOPMENT_WHERE }

/** Proyectos que se auditan en algún ámbito y tienen monitor en Uptime Kuma. */
export const AUDIT_WHERE = { OR: [PRODUCTION_WHERE, DEVELOPMENT_WHERE] } satisfies Prisma.ProjectWhereInput

/** En qué ámbitos se audita cada proyecto. */
export async function auditScopes(ids?: string[]) {
  const out = new Map<string, Scope[]>()
  for (const scope of SCOPES) {
    const rows = await prisma.project.findMany({ where: { AND: [WHERE[scope], ids ? { id: { in: ids } } : {}] }, select: { id: true } })
    for (const { id } of rows) out.set(id, [...(out.get(id) ?? []), scope])
  }
  return out
}

/**
 * Cierra los avisos de los ámbitos en los que un proyecto ya no está: si no, seguirían abiertos para siempre.
 * Se dan por resueltos en vez de borrarlos para no perder los ignorados a mano si el proyecto vuelve.
 */
export async function forgetOutOfScope() {
  for (const scope of SCOPES) {
    await prisma.projectAdvisory.updateMany({ where: { scope, resolvedAt: null, project: { NOT: WHERE[scope] } }, data: { resolvedAt: new Date() } })
    await prisma.projectAudit.deleteMany({ where: { scope, project: { NOT: WHERE[scope] } } })
  }
}

/** Carpeta principal de los proyectos de desarrollo; con `due`, solo de los que toca auditar. */
export async function developmentTargets(opts: { due?: boolean } = {}) {
  const projects = await prisma.project.findMany({
    where: DEVELOPMENT_WHERE,
    select: { id: true, name: true, audits: { where: { scope: 'development' } }, locations: { where: { kind: 'MAIN', missing: false }, select: { path: true }, take: 1 } },
    orderBy: { name: 'asc' },
  })
  return projects.filter((p) => !opts.due || auditDue(p.audits[0])).map((p) => ({ projectId: p.id, name: p.name, path: p.locations[0].path }))
}

// framework del escáner → producto de endoflife.date
const EOL_PRODUCTS: Record<string, string> = { 'Next.js': 'nextjs', Angular: 'angular', Nuxt: 'nuxt', Vue: 'vue', React: 'react', Svelte: 'svelte', Astro: 'astro' }
type Cycle = { cycle: string; eol: string | boolean; latest?: string }
const cycles = new Map<string, Promise<Cycle[] | null>>()

function loadCycles(product: string) {
  if (!cycles.has(product)) {
    cycles.set(product, fetch(`https://endoflife.date/api/${product}.json`, { signal: AbortSignal.timeout(10_000) })
      .then((r) => (r.ok ? (r.json() as Promise<Cycle[]>) : null))
      .catch(() => null))
  }
  return cycles.get(product)!
}

const ended = (c: Cycle, today: string) => c.eol === true || (typeof c.eol === 'string' && c.eol <= today)

/** Aviso si la rama del framework («Next.js 14.2.3») ya no recibe parches de seguridad. */
export async function eolFinding(framework: string | null): Promise<Finding | null> {
  const m = framework?.match(/^(.+?)\s+v?(\d[\w.]*)/)
  const product = m && EOL_PRODUCTS[m[1]]
  if (!m || !product) return null
  const list = await loadCycles(product)
  if (!list?.length) return null
  const version = m[2]
  // la rama más concreta que encaja: «3.5» antes que «3»
  const cycle = list.filter((c) => version === c.cycle || version.startsWith(`${c.cycle}.`)).sort((a, b) => b.cycle.length - a.cycle.length)[0]
  const today = new Date().toISOString().slice(0, 10)
  if (!cycle || !ended(cycle, today)) return null
  const supported = list.filter((c) => !ended(c, today)).sort((a, b) => compareVersions(b.cycle, a.cycle))[0]
  return {
    advisoryId: `EOL:${product}-${cycle.cycle}`, package: m[1], ecosystem: 'framework', installed: version,
    fixedIn: supported?.latest ?? supported?.cycle ?? null, severity: 'high',
    summary: `La rama ${cycle.cycle} de ${m[1]} ya no recibe parches de seguridad${typeof cycle.eol === 'string' ? ` desde el ${cycle.eol}` : ''}`,
    url: `https://endoflife.date/${product}`, dev: false, lockfile: null,
  }
}

/** Apunta un intento de auditoría y, si se sabe, su resultado. */
export async function saveAudit(projectId: string, scope: Scope, data: { auditedAt?: Date; error?: string | null; source?: string | null } = {}) {
  const row = { ...data, attemptedAt: new Date() }
  await prisma.projectAudit.upsert({ where: { projectId_scope: { projectId, scope } }, create: { projectId, scope, ...row }, update: row })
}

/**
 * Guarda una auditoría: altas y actualizaciones de lo visto, y da por resuelto lo que ya no aparece en ese ámbito.
 * `framework`: el de lo revisado; si no se da, el de la ficha, que sale de la carpeta de desarrollo.
 */
export async function importAudit(projectId: string, scope: Scope, result: { findings: Finding[]; framework?: string | null; source?: string } | { error: string }) {
  const now = new Date()
  if ('error' in result) return saveAudit(projectId, scope, { error: result.error.slice(0, 500) })
  const p = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { framework: true } })
  const eol = await eolFinding(result.framework === undefined ? p.framework : result.framework)
  const findings = eol ? [...result.findings, eol] : result.findings
  const seen: string[] = []
  for (const f of findings) {
    const key = { projectId, scope, advisoryId: f.advisoryId, package: f.package, installed: f.installed }
    const data = { ecosystem: f.ecosystem, fixedIn: f.fixedIn, severity: f.severity, summary: f.summary, url: f.url, dev: f.dev, lockfile: f.lockfile, lastSeenAt: now, resolvedAt: null }
    const row = await prisma.projectAdvisory.upsert({ where: { projectId_scope_advisoryId_package_installed: key }, create: { ...key, ...data, firstSeenAt: now }, update: data })
    seen.push(row.id)
  }
  await prisma.projectAdvisory.updateMany({ where: { projectId, scope, resolvedAt: null, id: { notIn: seen } }, data: { resolvedAt: now } })
  // lo resuelto hace más de 90 días ya no aporta nada
  await prisma.projectAdvisory.deleteMany({ where: { projectId, resolvedAt: { lt: new Date(now.getTime() - 90 * 86_400_000) } } })
  await saveAudit(projectId, scope, { auditedAt: now, error: null, source: result.source ?? null })
}

/** Auditoría de las carpetas de desarrollo desde este equipo (modo local, sin trabajador). */
export async function runAudit(log: (msg: string) => void = () => {}, ids?: string[]) {
  const { auditDir } = await import('./audit')
  const { existsSync } = await import('node:fs')
  const targets = (await developmentTargets()).filter((t) => !ids || ids.includes(t.projectId))
  for (const t of targets) {
    if (!existsSync(t.path)) { log(`${t.name}: la carpeta no está (¿disco desconectado?)`); continue }
    try {
      const findings = await auditDir(t.path)
      await importAudit(t.projectId, 'development', { findings, source: t.path })
      log(`${t.name}: ${findings.length} vulnerabilidades`)
    } catch (e) {
      await importAudit(t.projectId, 'development', { error: (e as Error).message })
      log(`${t.name}: ${(e as Error).message}`)
    }
  }
  return targets.length
}
