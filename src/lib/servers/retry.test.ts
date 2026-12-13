import { describe, expect, test } from 'bun:test'
import { AUTH_ERROR, manualWaitMin, pauseAfterReject } from './retry'
import { classifySshError } from './ssh'

const now = new Date('2026-12-13T22:00:00Z')
const ago = (min: number) => new Date(now.getTime() - min * 60_000)

describe('reintentos tras un rechazo', () => {
  test('el rechazo de usuario o clave de ssh es el que hace esperar', () => {
    expect(classifySshError('infobar@host: Permission denied (publickey).', 255)).toEqual({ error: AUTH_ERROR, rejected: true })
  })

  test('las tareas esperan un día si se rechaza la clave y media hora si es la huella', () => {
    expect(pauseAfterReject(AUTH_ERROR, now).getTime() - now.getTime()).toBe(24 * 3_600_000)
    expect(pauseAfterReject('clave de host no confiada', now).getTime() - now.getTime()).toBe(30 * 60_000)
  })

  test('a mano hay que esperar 5 minutos desde el último rechazo', () => {
    expect(manualWaitMin({ error: AUTH_ERROR, lastAttemptAt: ago(0) }, now)).toBe(5)
    expect(manualWaitMin({ error: AUTH_ERROR, lastAttemptAt: ago(3.5) }, now)).toBe(2)
    expect(manualWaitMin({ error: AUTH_ERROR, lastAttemptAt: ago(5) }, now)).toBe(0)
  })

  test('otros fallos se pueden reintentar al momento', () => {
    expect(manualWaitMin({ error: 'red', lastAttemptAt: ago(0) }, now)).toBe(0)
    expect(manualWaitMin({ error: null, lastAttemptAt: null }, now)).toBe(0)
  })
})
