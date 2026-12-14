/**
 * Busca bases de datos SQLite en lo que usan los contenedores de un servidor (volúmenes y carpetas montadas), por SSH con
 * la clave de administración. Solo lee: del fichero mira los primeros 15 bytes (para saber que es SQLite), tamaño y fecha.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { ADMIN_KEY, ADMIN_USER_RE } from '../servers/install'
import { classifySshError } from '../servers/ssh'
import type { Mount } from './coverage'

// M = carpeta montada en un contenedor; F = fichero SQLite
const SCRIPT = String.raw`
command -v docker >/dev/null 2>&1 || { echo FIN; exit 0; }
ids=$(docker ps -aq --no-trunc) || exit 4
[ -n "$ids" ] || { echo FIN; exit 0; }
mounts=$(docker inspect --format '{{$n := .Name}}{{$s := index .Config.Labels "com.docker.swarm.service.name"}}{{$i := .Config.Image}}{{$r := .State.Running}}{{range .Mounts}}M{{"\t"}}{{if $s}}{{$s}}{{else}}{{$n}}{{end}}{{"\t"}}{{$i}}{{"\t"}}{{$r}}{{"\t"}}{{.Type}}{{"\t"}}{{.Name}}{{"\t"}}{{.Source}}{{"\t"}}{{.Destination}}{{println}}{{end}}' $ids) || exit 4
printf '%s\n' "$mounts" | grep '^M'
# Zerobyte monta carpetas enteras para copiarlas: de las suyas, solo interesa la de sus datos
printf '%s\n' "$mounts" | awk -F '\t' '$1 == "M" && ($3 !~ /zerobyte/ || $8 == "/var/lib/zerobyte") && ($5 == "volume" || $5 == "bind") { print $7 }' | sort -u | while IFS= read -r d; do
  case "$d" in
    /proc*|/sys*|/dev*|/run*|/var/run*|/etc*|/boot*|/usr*|/lib*|/tmp*|/var/log*|/var/lib/docker|/var/lib/docker/volumes|/var/lib/containerd*) continue ;;
    /*/*) ;;
    *) continue ;;
  esac
  timeout 60 nice find "$d" -xdev -maxdepth 8 \( -name node_modules -o -name .git \) -prune -o -type f -size +0 \( -iname '*.sqlite' -o -iname '*.sqlite3' -o -iname '*.db' -o -iname '*.db3' \) -print 2>/dev/null
done | sort -u | head -n 2000 | while IFS= read -r f; do
  [ "$(head -c 15 "$f" 2>/dev/null | tr -d '\0')" = "SQLite format 3" ] && stat -c "F	%s	%Y	%n" "$f"
done
echo FIN
`

export type FoundSqlite = { path: string; size: number; modifiedAt: Date; volume: string | null; container: string | null }

export function parseSqliteScan(out: string): { files: FoundSqlite[]; zerobyteMounts: Mount[] } {
  const rows = out.split('\n').map((l) => l.split('\t'))
  const mounts = rows.filter((r) => r[0] === 'M' && r.length >= 8).map(([, name, image, running, type, volume, source, destination]) =>
    ({ name: name.replace(/^\//, ''), image, running: running === 'true', type, volume, source, destination }))
  const own = mounts.filter((m) => !/zerobyte/i.test(m.image) || m.destination === '/var/lib/zerobyte')
  const files = rows.filter((r) => r[0] === 'F' && r.length === 4).map(([, size, mtime, file]) => {
    // de quién es: la carpeta más concreta y, si la comparten varios, el que está en marcha
    const m = own.filter((x) => file === x.source || file.startsWith(`${x.source}/`)).sort((a, b) => b.source.length - a.source.length || Number(b.running) - Number(a.running))[0]
    return { path: file, size: Number(size), modifiedAt: new Date(Number(mtime) * 1000), volume: m?.type === 'volume' ? m.volume : null, container: m?.name ?? null }
  })
  const zerobyteMounts = mounts.filter((m) => /zerobyte/i.test(m.image) && m.running).map(({ source, destination }) => ({ source, destination }))
  return { files, zerobyteMounts }
}

type Target = { host: string; sshPort: number; adminUser: string | null }
export type SqliteScan = { ok: true; files: FoundSqlite[]; zerobyteMounts: Mount[] } | { ok: false; error: string }

export async function scanSqlite(s: Target): Promise<SqliteScan> {
  const user = s.adminUser
  // sin un usuario que acepte la clave no se intenta: cada rechazo cuenta para el fail2ban del servidor
  if (!user || !ADMIN_USER_RE.test(user) || !existsSync(ADMIN_KEY)) return { ok: false, error: 'Central no tiene acceso de administración: instala o actualiza infobar desde la ficha del servidor' }
  const { code, out, err } = await new Promise<{ code: number | null; out: string; err: string }>((resolve) => {
    const child = spawn('ssh', ['-T', '-p', String(s.sshPort), '-i', ADMIN_KEY, '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '-o', 'ServerAliveInterval=10',
      '-o', 'StrictHostKeyChecking=yes', '-o', 'LogLevel=ERROR', '--', `${user}@${s.host}`, user === 'root' ? 'sh -s' : 'sudo -n sh -s'], { stdio: ['pipe', 'pipe', 'pipe'] })
    let out = '', err = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), 10 * 60_000)
    child.stdout.on('data', (d: Buffer) => { if (out.length < 4_000_000) out += d.toString('utf8') })
    child.stderr.on('data', (d: Buffer) => { if (err.length < 8_000) err += d.toString('utf8') })
    child.on('error', () => { clearTimeout(timer); resolve({ code: null, out: '', err: 'no se pudo lanzar ssh' }) })
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out, err }) })
    child.stdin.on('error', () => {})
    child.stdin.end(SCRIPT)
  })
  // una lista a medias haría desaparecer ficheros: solo vale si llegó al final
  if (out.trimEnd().endsWith('FIN')) return { ok: true, ...parseSqliteScan(out) }
  if (/sudo:/.test(err)) return { ok: false, error: `${user} necesita escribir su contraseña para usar sudo: Central no puede mirar los volúmenes` }
  if (code === 255) return { ok: false, error: classifySshError(err, code).error }
  return { ok: false, error: 'La búsqueda no ha terminado en el servidor' }
}
