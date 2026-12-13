import { describe, expect, test } from 'bun:test'

// las cuentas propias se leen al cargar el módulo
process.env.CENTRAL_OWNERS = ' MiUsuario , mi-org '
const { isOwnRemote, ownersFrom } = await import('./scanner')

describe('cuentas propias (CENTRAL_OWNERS)', () => {
  test('separa por comas, quita espacios y vacíos y pasa a minúsculas', () => {
    expect(ownersFrom(' MiUsuario , mi-org ,, ')).toEqual(['miusuario', 'mi-org'])
    expect(ownersFrom()).toEqual([])
  })

  test('un remoto de una cuenta propia no es de un tercero, el de otra sí', () => {
    expect(isOwnRemote('git@github.com:miusuario/central.git')).toBe(true)
    expect(isOwnRemote('https://github.com/Mi-Org/web')).toBe(true)
    expect(isOwnRemote('https://github.com/otro/proyecto')).toBe(false)
  })
})
