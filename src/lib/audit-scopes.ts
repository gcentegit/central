/** Ámbitos de la auditoría de dependencias: lo que está en producción (repositorio remoto) y las carpetas de desarrollo. */
export const SCOPES = ['production', 'development'] as const
export type Scope = (typeof SCOPES)[number]
export const SCOPE_LABEL: Record<Scope, string> = { production: 'Producción', development: 'Desarrollo' }

const HOUR = 3_600_000
/** Sin auditoría buena en este tiempo se avisa. */
const AUDIT_STALE_MS = 72 * HOUR

type State = { auditedAt: Date | null; attemptedAt: Date | null; error: string | null } | null | undefined

/** ¿Toca auditar? Una vez al día; si falló, se reintenta a la hora. */
export function auditDue(a: State, now = Date.now()) {
  if (!a?.attemptedAt) return true
  return now - a.attemptedAt.getTime() > (a.error ? HOUR : 24 * HOUR)
}

export const auditStale = (a: State, now = Date.now()) => !a?.auditedAt || now - a.auditedAt.getTime() > AUDIT_STALE_MS
