import { describe, expect, test } from 'bun:test'
import { cloneCommand, cloneError } from './git-clone'

const src = { host: 'github.com', path: 'titular/web', branch: 'main', token: { user: 'x-access-token', token: 'SECRETO' } }

describe('clon de producción', () => {
  test('el token no va en los argumentos, solo en una cabecera para ese servidor', () => {
    const { args, env } = cloneCommand(src, '/tmp/x')
    expect(args.join(' ')).not.toContain('SECRETO')
    expect(args.at(-2)).toBe('https://github.com/titular/web.git')
    const i = Object.entries(env).find(([, v]) => v === 'http.https://github.com/.extraHeader')![0].split('_').at(-1)
    expect(env[`GIT_CONFIG_VALUE_${i}`]).toBe(`Authorization: Basic ${Buffer.from('x-access-token:SECRETO').toString('base64')}`)
  })

  test('rechaza servidores, rutas y ramas que git podría entender como otra cosa', () => {
    expect(() => cloneCommand({ ...src, host: 'github.com/otro' }, '/tmp/x')).toThrow()
    expect(() => cloneCommand({ ...src, path: '../x' }, '/tmp/x')).toThrow()
    expect(() => cloneCommand({ ...src, branch: '--upload-pack=x' }, '/tmp/x')).toThrow()
  })

  test('el error distingue si falta el token, si no llega o si no existe la rama', () => {
    const denied = "fatal: could not read Username for 'https://github.com': terminal prompts disabled"
    expect(cloneError(denied, { ...src, token: null })).toContain('añade un token')
    expect(cloneError('remote: Repository not found.', src)).toContain('Contents')
    expect(cloneError('fatal: Remote branch main not found in upstream origin', src)).toContain('La rama main no existe')
    expect(cloneError("fatal: unable to access 'https://github.com/x/': Could not resolve host: github.com", src)).toContain('No se pudo conectar')
  })
})
