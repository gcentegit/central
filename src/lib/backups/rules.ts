/**
 * Cuándo un respaldo está mal. Un único sitio para la campana, Pendientes y las tarjetas. Sin base de datos ni Next.
 */
/** Almacén S3 donde Central guarda su propia copia. */
export const STORE_PROVIDER = 'S3_BACKUP' as const
const HOUR = 3_600_000
const DAY = 24 * HOUR
/** Margen sobre la frecuencia de la copia: una diaria avisa a las 26 h. */
const MARGIN = 2 * HOUR
/** Sin poder leer Dokploy o Zerobyte en este tiempo, el estado de sus copias ya no se conoce. */
export const UNREAD_MS = 3 * HOUR

/** Cada cuánto debería haber una copia según su cron; null si no se programa (solo a mano). */
export function maxAgeMs(cron: string | null): number | null {
  const named: Record<string, number> = { '@hourly': DAY, '@daily': DAY, '@midnight': DAY, '@weekly': 7 * DAY, '@monthly': 31 * DAY, '@yearly': 366 * DAY, '@annually': 366 * DAY }
  const c = cron?.trim().toLowerCase()
  if (!c) return null
  if (named[c]) return named[c] + MARGIN
  // con segundos delante son seis campos: los cinco últimos son los de siempre
  const [, , dom, month, dow] = c.split(/\s+/).slice(-5)
  const any = (f: string | undefined) => !f || f === '*' || f === '?' || f === '*/1'
  if (!any(month)) return 366 * DAY + MARGIN
  if (!any(dom)) return (/^\*\/\d+$/.test(dom) ? Number(dom.slice(2)) : /[,-]/.test(dom) ? 16 : 31) * DAY + MARGIN
  // varios días a la semana (lunes a viernes): hasta cuatro días sin copia puede ser normal
  if (!any(dow)) return (/[,-]/.test(dow) ? 4 : 7) * DAY + MARGIN
  return DAY + MARGIN
}

export type BackupRow = { status: string; schedule: string | null; lastOkAt: Date | null; lastError: string | null; firstSeenAt: Date }
export type Tone = 'ok' | 'warn' | 'bad' | 'muted'
export type BackupState = { tone: Tone; label: string; alert?: { level: 'critical' | 'warning'; detail: string } }

/** `read`: última lectura buena del origen. Si es vieja no se acusa a la copia de ir atrasada: no se sabe. */
export function backupState(b: BackupRow, read: Date | null, now = Date.now()): BackupState {
  if (b.status === 'missing') return { tone: 'bad', label: 'Sin respaldo', alert: { level: 'critical', detail: b.lastError ?? 'Base de datos sin respaldo' } }
  if (b.status === 'disabled') return { tone: 'muted', label: 'Desactivado' }
  if (b.status === 'error') return { tone: 'bad', label: 'Falló', alert: { level: 'critical', detail: `La última copia ha fallado${b.lastError ? `: ${b.lastError}` : ''}` } }
  if (!read || now - read.getTime() > UNREAD_MS) return { tone: 'muted', label: 'Sin dato' }
  const max = maxAgeMs(b.schedule)
  if (max === null) return b.lastOkAt ? { tone: 'muted', label: 'Solo a mano' } : { tone: 'warn', label: 'Solo a mano, sin copias', alert: { level: 'warning', detail: 'No tiene programación ni se ha copiado nunca' } }
  if (now - (b.lastOkAt ?? b.firstSeenAt).getTime() > max) {
    const days = b.lastOkAt ? Math.floor((now - b.lastOkAt.getTime()) / DAY) : 0
    return { tone: 'bad', label: 'Atrasado', alert: { level: 'warning', detail: b.lastOkAt ? `Sin copia buena desde hace ${days} ${days === 1 ? 'día' : 'días'}` : 'Todavía no hay ninguna copia buena' } }
  }
  if (b.status === 'running') return { tone: 'ok', label: 'Copiando' }
  return b.lastOkAt ? { tone: 'ok', label: 'Al día' } : { tone: 'muted', label: 'Aún sin copias' }
}

/** Una copia que no se puede restaurar no sirve, aunque esté al día. Las que no se pueden probar no avisan. */
export function testAlert(b: { testStatus: string | null; testError: string | null }): BackupState['alert'] | undefined {
  return b.testStatus === 'error' ? { level: 'critical', detail: `La copia no pasa la prueba de restauración: ${b.testError ?? 'sin motivo'}` } : undefined
}
