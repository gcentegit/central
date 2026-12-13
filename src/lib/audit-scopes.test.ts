import { expect, test } from 'bun:test'
import { auditDue, auditStale } from './audit-scopes'

const now = Date.now()
const ago = (h: number) => new Date(now - h * 3_600_000)

test('se audita lo nuevo, lo de hace más de un día y, si falló, a la hora', () => {
  expect(auditDue(null, now)).toBe(true)
  expect(auditDue({ auditedAt: ago(23), attemptedAt: ago(23), error: null }, now)).toBe(false)
  expect(auditDue({ auditedAt: ago(25), attemptedAt: ago(25), error: null }, now)).toBe(true)
  expect(auditDue({ auditedAt: ago(30), attemptedAt: ago(0.5), error: 'x' }, now)).toBe(false)
  expect(auditDue({ auditedAt: ago(30), attemptedAt: ago(2), error: 'x' }, now)).toBe(true)
})

test('los intentos fallidos no cuentan como auditoría reciente', () => {
  expect(auditStale({ auditedAt: ago(80), attemptedAt: ago(1), error: 'x' }, now)).toBe(true)
  expect(auditStale({ auditedAt: ago(70), attemptedAt: ago(1), error: 'x' }, now)).toBe(false)
})
