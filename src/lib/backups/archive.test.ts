import { describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { backupKey, decryptFile, encryptFile, expired, fileDate, fileName } from './archive'
import { SkipTest, restoreError } from './postgres'
import { missingRows } from './restore-test'
import { testAlert } from './rules'

const KEY = randomBytes(32)
const at = (iso: string) => fileName(new Date(iso))

test('el nombre lleva la fecha y lo ajeno no se toca', () => {
  expect(at('2026-12-14T03:04:05.678Z')).toBe('central/central-20261214T030405Z.dump.enc')
  expect(fileDate(at('2026-12-14T03:04:05Z'))?.toISOString()).toBe('2026-12-14T03:04:05.000Z')
  expect(fileDate('central/otra-cosa.zip')).toBeNull()
  expect(expired(['central/otra-cosa.zip', 'dokploy/x.sql.gz'])).toEqual([])
})

describe('qué copias se conservan', () => {
  test('7 diarias, 4 semanales y 6 mensuales', () => {
    const keys = Array.from({ length: 400 }, (_, i) => at(new Date(Date.UTC(2026, 11, 14, 3) - i * 86_400_000).toISOString()))
    const old = new Set(expired(keys))
    const days = keys.filter((k) => !old.has(k)).map((k) => fileDate(k)!.toISOString().slice(0, 10))
    expect(days).toEqual(['2026-12-14', '2026-12-13', '2026-12-12', '2026-12-11', '2026-12-10', '2026-12-09', '2026-12-08',
      '2026-12-06', '2026-11-30', '2026-11-29', '2026-10-31', '2026-09-30', '2026-08-31', '2026-07-31'])
  })
  test('haciendo una cada día se llega a lo mismo: hoy no se borra la que hará falta mañana', () => {
    let kept: string[] = []
    for (let i = 400; i >= 0; i--) {
      kept.push(at(new Date(Date.UTC(2026, 11, 14, 3) - i * 86_400_000).toISOString()))
      const old = new Set(expired(kept))
      kept = kept.filter((k) => !old.has(k))
    }
    const days = kept.map((k) => fileDate(k)!.toISOString().slice(0, 10))
    expect(days).toContain('2026-11-29')
    expect(days).toContain('2026-07-31')
  })
  test('si dejan de hacerse copias no se borran las viejas, y de un mismo día queda la última', () => {
    expect(expired([at('2025-01-01T00:00:00Z'), at('2025-01-02T00:00:00Z')])).toEqual([])
    expect(expired([at('2026-12-14T01:00:00Z'), at('2026-12-14T09:00:00Z')])).toEqual([at('2026-12-14T01:00:00Z')])
  })
})

test('cifra y descifra; con otra clave, dañada o a medias falla y no deja nada', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'central-test-'))
  const [a, enc, out] = ['a', 'enc', 'out'].map((n) => path.join(dir, n))
  try {
    for (const size of [1, 16, 200_000]) {
      const data = randomBytes(size)
      await fs.writeFile(a, data)
      await encryptFile(a, enc, KEY)
      await decryptFile(enc, out, KEY)
      expect(data.equals(await fs.readFile(out))).toBe(true)
    }
    await fs.rm(out)
    const bytes = await fs.readFile(enc)
    await expect(decryptFile(enc, out, randomBytes(32))).rejects.toThrow('no se puede descifrar')
    await fs.writeFile(enc, bytes.subarray(0, -5))
    await expect(decryptFile(enc, out, KEY)).rejects.toThrow('no se puede descifrar')
    await fs.writeFile(enc, 'nada')
    await expect(decryptFile(enc, out, KEY)).rejects.toThrow('no es una copia')
    expect(await Bun.file(out).exists()).toBe(false)
  } finally { await fs.rm(dir, { recursive: true, force: true }) }
})

test('la clave es obligatoria y bien formada', () => {
  expect(() => backupKey('')).toThrow('Falta CENTRAL_BACKUP_KEY')
  expect(() => backupKey('corta')).toThrow('32 bytes')
})

test('distingue una copia mala de una que no se puede probar, sin enseñar datos', () => {
  expect(restoreError('pg_restore: error: could not execute query: ERROR:  extension "postgis" is not available\nDETAIL: x')).toBeInstanceOf(SkipTest)
  expect(restoreError('pg_restore: error: unsupported version (1.99) in file header')).toBeInstanceOf(SkipTest)
  const bad = restoreError('pg_restore: error: could not execute query: ERROR:  duplicate key value violates unique constraint "u"\nDETAIL:  Key (email)=(a@b.c) is duplicated.')
  expect(bad).not.toBeInstanceOf(SkipTest)
  expect(bad.message).toBe('duplicate key value violates unique constraint "u"')
  expect(missingRows({ a: 1, b: 2, c: 3 }, { a: 1, b: 1 })).toEqual(['b', 'c'])
  expect(testAlert({ testStatus: 'skipped', testError: 'x' })).toBeUndefined()
  expect(testAlert({ testStatus: 'error', testError: 'x' })?.level).toBe('critical')
})
