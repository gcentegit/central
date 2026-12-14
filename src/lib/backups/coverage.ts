/**
 * ¿Qué copia protege un fichero SQLite? Ante la duda, ninguna: es peor creer que hay copia que recibir un aviso de más.
 * Sin base de datos ni Next.
 */
import path from 'node:path/posix'
import type { Covers } from './types'

export type Mount = { source: string; destination: string }
export type CoverRow = { label: string; volumeServerId: string | null; covers: Covers | null; good: boolean }
export type SqliteRef = { serverId: string; path: string; volume: string | null }
export type ServerRef = { id: string; hosts: string[]; zerobyteMounts: Mount[] | null }

const within = (p: string, dir: string) => p === dir || dir === '/' || p.startsWith(dir.endsWith('/') ? dir : `${dir}/`)

/** Patrón de exclusión de restic a expresión regular; sin barra inicial, en cualquier punto de la ruta. */
function glob(pattern: string) {
  const body = pattern.replace(/\/+$/, '').split('**').map((part) => part.replace(/[.+^${}()|\\]/g, '\\$&').replaceAll('*', '[^/]*').replaceAll('?', '[^/]')).join('.*')
  return new RegExp(`${pattern.startsWith('/') ? '^' : '(^|/)'}${body}(/|$)`, 'i')
}
const hit = (pattern: string, p: string) => { try { return glob(pattern).test(p) } catch { return true } }

/** Ruta del servidor tal como la ve el contenedor, por la carpeta montada más concreta; null si no la ve. */
export function toContainer(p: string, mounts: Mount[]) {
  const m = mounts.filter((x) => within(p, x.source)).sort((a, b) => b.source.length - a.source.length)[0]
  return m ? path.join(m.destination, path.relative(m.source, p)) : null
}

export function pathCovered(file: string, c: Extract<Covers, { type: 'path' }>) {
  if (!within(file, c.base)) return false
  const rel = `/${path.relative(c.base, file)}`
  // «!» reincluye y cambia el sentido de las demás: no se interpreta
  if ([...c.include, ...c.exclude].some((x) => x.startsWith('!'))) return false
  if (c.exclude.some((x) => hit(x, file) || hit(x, rel))) return false
  return !c.include.length || c.include.some((x) => within(file, x) || within(rel, x) || hit(x, file) || hit(x, rel))
}

export function coveredBy(f: SqliteRef, rows: CoverRow[], servers: ServerRef[]): string | null {
  const server = servers.find((s) => s.id === f.serverId)
  const zerobyteHosts = servers.filter((s) => s.zerobyteMounts?.length)
  for (const r of rows) {
    if (!r.good || !r.covers) continue
    const c = r.covers
    if (c.type === 'volume' && f.volume === c.volume && (!r.volumeServerId || r.volumeServerId === f.serverId)) return r.label
    if (c.type !== 'path') continue
    if (c.host) {
      if (server?.hosts.includes(c.host) && pathCovered(f.path, c)) return r.label
    } else if (zerobyteHosts.length === 1 && zerobyteHosts[0].id === f.serverId) {
      // si hay dos Zerobyte no se sabe de cuál es la copia
      const inside = toContainer(f.path, zerobyteHosts[0].zerobyteMounts!)
      if (inside && pathCovered(inside, c)) return r.label
    }
  }
  return null
}
