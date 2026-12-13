/**
 * Clon superficial de un repositorio remoto en una carpeta temporal, solo para leerlo. Sin base de datos ni Next.
 * El token va en una cabecera por variables de entorno: no aparece en la URL, en los argumentos del proceso ni en los
 * errores. Del repositorio no se ejecuta nada (sin hooks, submódulos ni filtros) y los enlaces simbólicos no se siguen.
 */
import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const PREFIX = 'central-clon-'
const TIMEOUT_MS = 5 * 60_000
const LEFTOVER_MS = 60 * 60_000

export type CloneSource = { host: string; path: string; branch?: string | null; token?: { user: string; token: string } | null }

const HOST = /^[A-Za-z0-9.-]+(:\d+)?$/
const REPO = /^[\w.~-]+(\/[\w.~-]+)+$/
const BRANCH = /^\w[\w./-]*$/

/** Argumentos y entorno de git para clonar. Lanza si algo no tiene la forma esperada. */
export function cloneCommand({ host, path: repo, branch, token }: CloneSource, dir: string) {
  if (!HOST.test(host) || !REPO.test(repo) || repo.split('/').includes('..')) throw new Error('No se reconoce el repositorio en la URL')
  if (branch && (!BRANCH.test(branch) || branch.includes('..'))) throw new Error('Nombre de rama no válido')
  const config: [string, string][] = [
    ['protocol.allow', 'never'],
    ['protocol.https.allow', 'always'],
    ['core.hooksPath', '/dev/null'],
    ['core.symlinks', 'false'],
    ['filter.lfs.smudge', ''],
    ['filter.lfs.process', ''],
    ['filter.lfs.required', 'false'],
    ['credential.helper', ''],
  ]
  if (token) config.push([`http.https://${host}/.extraHeader`, `Authorization: Basic ${Buffer.from(`${token.user}:${token.token}`).toString('base64')}`])
  const env: Record<string, string> = { GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C', GIT_CONFIG_COUNT: String(config.length) }
  config.forEach(([k, v], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = k
    env[`GIT_CONFIG_VALUE_${i}`] = v
  })
  const args = ['clone', '--quiet', '--depth', '1', '--single-branch', '--no-tags', ...(branch ? ['--branch', branch] : []), '--', `https://${host}/${repo}.git`, dir]
  return { args, env }
}

/** Motivo legible de un clon fallido; nunca la salida de git tal cual. */
export function cloneError(stderr: string, src: CloneSource) {
  if (/Remote branch \S+ not found/i.test(stderr)) return `La rama ${src.branch} no existe en ${src.path}`
  if (/Authentication failed|could not read Username|repository \S+ not found|Repository not found|returned error: 40[134]|access denied/i.test(stderr)) {
    return src.token
      ? `El token de Ajustes no puede leer ${src.path}: necesita permiso de lectura del contenido (Contents)`
      : `${src.path} es privado o no existe: añade un token en Ajustes › Repositorios`
  }
  if (/Could not resolve host|timed out|Failed to connect|unable to access/i.test(stderr)) return `No se pudo conectar con ${src.host}`
  return `No se pudo descargar ${src.path}`
}

/** Borra lo que dejara un proceso cortado a medias. */
async function sweep() {
  for (const name of await fs.readdir(os.tmpdir())) {
    if (!name.startsWith(PREFIX)) continue
    const dir = path.join(os.tmpdir(), name)
    const st = await fs.stat(dir).catch(() => null)
    if (st && Date.now() - st.mtimeMs > LEFTOVER_MS) await fs.rm(dir, { recursive: true, force: true }).catch(() => null)
  }
}

/** Clona, llama a `use` con la carpeta del clon y la borra siempre, también si falla. */
export async function withClone<T>(src: CloneSource, use: (dir: string, commit: string) => Promise<T>): Promise<T> {
  await sweep()
  const base = await fs.mkdtemp(path.join(os.tmpdir(), PREFIX))
  const dir = path.join(base, 'repo')
  try {
    const { args, env } = cloneCommand(src, dir)
    try {
      await run('git', args, { timeout: TIMEOUT_MS, env: { ...process.env, ...env } })
    } catch (e) {
      const err = e as NodeJS.ErrnoException & { stderr?: string; killed?: boolean }
      if (err.code === 'ENOENT') throw new Error('Falta git en el equipo que descarga los repositorios')
      throw new Error(err.killed ? `${src.path} tarda demasiado en descargarse` : cloneError(err.stderr ?? '', src))
    }
    const commit = (await run('git', ['-C', dir, 'rev-parse', '--short', 'HEAD'])).stdout.trim()
    return await use(dir, commit)
  } finally {
    await fs.rm(base, { recursive: true, force: true })
  }
}
