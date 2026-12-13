import { describe, expect, test } from 'bun:test'
import { insideRoots, pickWorker } from './worker-routing'

const vps = { id: 'vps', jobs: ['scan', 'audit'], roots: ['/home/u/proyectos'], online: true }
const mac = { id: 'mac', jobs: ['scan', 'audit', 'worktree', 'assistant'], roots: ['/Users/u/Dev/'], online: false }

describe('insideRoots', () => {
  test('la propia carpeta y lo que cuelga de ella, con o sin barra final', () => {
    expect(insideRoots('/Users/u/Dev', mac.roots)).toBe(true)
    expect(insideRoots('/Users/u/Dev/web', mac.roots)).toBe(true)
  })
  test('ni carpetas con el mismo principio, ni «..», ni rutas relativas', () => {
    expect(insideRoots('/home/u/proyectos-viejos/web', vps.roots)).toBe(false)
    expect(insideRoots('/home/u/proyectos/../.ssh', vps.roots)).toBe(false)
    expect(insideRoots('proyectos/web', vps.roots)).toBe(false)
  })
})

describe('pickWorker', () => {
  test('el que ve la carpeta, aunque esté apagado', () => {
    expect(pickWorker([vps, mac], 'audit', '/Users/u/Dev/web')?.id).toBe('mac')
    expect(pickWorker([vps, mac], 'audit', '/home/u/proyectos/web')?.id).toBe('vps')
  })
  test('ninguno si el que ve la carpeta no sabe hacerlo', () => {
    expect(pickWorker([vps, mac], 'worktree', '/home/u/proyectos/web')).toBeNull()
  })
  test('sin ruta, antes uno conectado', () => {
    expect(pickWorker([mac, vps], 'scan')?.id).toBe('vps')
  })
})
