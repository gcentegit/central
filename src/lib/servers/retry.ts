/**
 * Cuándo volver a intentar la lectura de un servidor que ha rechazado a Central. Cada rechazo de usuario o clave cuenta
 * para el fail2ban del servidor (de serie, 5 en 10 min), que bloquea la IP entera: la de Central y la de quien comparta
 * su salida a internet. Por eso no se insiste solo, y a mano se espera lo justo para no llegar al límite.
 */
export const AUTH_ERROR = 'autenticacion'
const MIN = 60_000
const PAUSE_MS = 30 * MIN
const AUTH_PAUSE_MS = 24 * 60 * MIN
const MANUAL_WAIT_MS = 5 * MIN

/** Hasta cuándo no lo intentan las tareas programadas tras un rechazo. */
export const pauseAfterReject = (error: string, now: Date) => new Date(now.getTime() + (error === AUTH_ERROR ? AUTH_PAUSE_MS : PAUSE_MS))

/** Minutos que faltan para poder leerlo a mano; 0 si ya se puede. */
export function manualWaitMin(s: { error: string | null; lastAttemptAt: Date | null }, now: Date) {
  if (s.error !== AUTH_ERROR || !s.lastAttemptAt) return 0
  return Math.max(0, Math.ceil((s.lastAttemptAt.getTime() + MANUAL_WAIT_MS - now.getTime()) / MIN))
}
