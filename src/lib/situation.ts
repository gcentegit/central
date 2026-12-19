/**
 * La «situación» de un proyecto en el listado: si tiene alertas abiertas (vulnerabilidades o ramas
 * de framework sin soporte), la auditoría de alguno de sus ámbitos (producción o desarrollo) falló o lleva días sin hacerse.
 * Un único sitio para decidir qué cuenta como alerta en la columna y el filtro de /proyectos;
 * el centro completo de alertas (campana y /alertas) vive en alerts.ts.
 */
import type { Prisma } from '@/generated/prisma/client'

export type Situation = 'critical' | 'warning' | 'ok'

export const SITUATION_LABEL: Record<Situation, string> = { critical: 'Alerta crítica', warning: 'Aviso', ok: 'Sin avisos' }

/** Avisos abiertos que obligan a actualizar: ni solo de desarrollo, con versión corregida, resueltos e ignorados fuera. */
export const OPEN_ADVISORY_WHERE = { resolvedAt: null, ignoredAt: null, dev: false, fixedIn: { not: null } } satisfies Prisma.ProjectAdvisoryWhereInput
export const CRIT_ADVISORY_WHERE = { ...OPEN_ADVISORY_WHERE, severity: 'critical' } satisfies Prisma.ProjectAdvisoryWhereInput
export const WARN_ADVISORY_WHERE = { ...OPEN_ADVISORY_WHERE, severity: { not: 'critical' } } satisfies Prisma.ProjectAdvisoryWhereInput

/** Una auditoría más vieja que esto ya se considera caducada (mismo umbral que el centro de alertas). */
export const AUDIT_STALE_MS = 3 * 86_400_000

export interface SituationInput {
  advisories: { severity: string }[]
  /** Una por ámbito auditado. */
  audits: { auditedAt: Date | null; error: string | null }[]
}

export interface SituationInfo { level: Situation; critical: number; warnings: number; reasons: string[] }

/** Nivel y motivo de la situación: crítica si hay alguna vulnerabilidad crítica, si no aviso si hay cualquier aviso. */
export function projectSituation(p: SituationInput, now = Date.now()): SituationInfo {
  const critical = p.advisories.filter((a) => a.severity === 'critical').length
  const rest = p.advisories.length - critical
  const reasons: string[] = []
  if (critical) reasons.push(`${critical === 1 ? 'Una vulnerabilidad crítica' : `${critical} vulnerabilidades críticas`} por actualizar`)
  if (rest) reasons.push(rest === 1 ? 'Una vulnerabilidad por actualizar' : `${rest} vulnerabilidades por actualizar`)
  const failed = p.audits.filter((a) => a.error).length
  const stale = p.audits.filter((a) => !a.error && a.auditedAt && now - a.auditedAt.getTime() > AUDIT_STALE_MS).length
  if (failed) reasons.push('La auditoría ha fallado')
  if (stale) reasons.push('Sin auditar las dependencias en 3 días')
  const warnTotal = rest + failed + stale
  const level: Situation = critical ? 'critical' : warnTotal ? 'warning' : 'ok'
  return { level, critical, warnings: warnTotal, reasons }
}

/** Filtro de la columna para el where de Prisma: 'criticas' | 'avisos' | 'sin'. */
export function situationFilter(sit: string, now = Date.now()): Prisma.ProjectWhereInput | null {
  const stale = new Date(now - AUDIT_STALE_MS)
  if (sit === 'criticas') return { advisories: { some: CRIT_ADVISORY_WHERE } }
  const noCrit = { advisories: { none: CRIT_ADVISORY_WHERE satisfies Prisma.ProjectAdvisoryWhereInput } }
  if (sit === 'avisos') return {
    ...noCrit,
    OR: [{ advisories: { some: WARN_ADVISORY_WHERE } }, { audits: { some: { error: { not: null } } } }, { audits: { some: { error: null, auditedAt: { lt: stale } } } }],
  }
  if (sit === 'sin') return {
    // sin ningún aviso abierto (críticos y demás): la unión de CRIT y WARN es OPEN
    advisories: { none: OPEN_ADVISORY_WHERE },
    audits: { none: { OR: [{ error: { not: null } }, { auditedAt: { lt: stale } }] } },
  }
  return null
}