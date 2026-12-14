/** Copias programadas de Zerobyte (restic). Su API está en 0.x: lo que cambie se arregla solo aquí. */
import { z } from 'zod'
import { getJson } from './http'
import type { BackupSource, Covers, ReadBackup } from './types'

const list = (v: string[] | null | undefined) => v ?? []

const Schedules = z.array(z.object({
  shortId: z.string(),
  name: z.string(),
  enabled: z.boolean(),
  cronExpression: z.string().nullish(),
  includePaths: z.array(z.string()).nullish(),
  includePatterns: z.array(z.string()).nullish(),
  excludePatterns: z.array(z.string()).nullish(),
  lastBackupAt: z.number().nullish(),
  lastBackupStatus: z.string().nullish(),
  lastBackupError: z.string().nullish(),
  volume: z.object({
    name: z.string(),
    agentId: z.string().nullish(),
    // solo la ruta y el servidor: las contraseñas de smb, webdav o sftp que puedan venir se descartan al leer
    config: z.object({ backend: z.string(), path: z.string().nullish(), host: z.string().nullish() }).nullish(),
  }),
  repository: z.object({ name: z.string() }),
}))
export type ZerobyteSchedule = z.infer<typeof Schedules>[number]

function covers(s: ZerobyteSchedule): Covers {
  const c = s.volume.config
  if (!c?.path) return { type: 'unknown' }
  const spec = { type: 'path' as const, base: c.path, include: [...list(s.includePaths), ...list(s.includePatterns)], exclude: list(s.excludePatterns) }
  if (c.backend === 'directory' && (s.volume.agentId ?? 'local') === 'local') return { ...spec, host: null }
  if (c.backend === 'sftp' && c.host) return { ...spec, host: c.host }
  return { type: 'unknown' }
}

/** De lo que da Zerobyte a lo que guarda Central. `lastBackupAt` es el último intento, bueno o malo. */
export function fromZerobyte(s: ZerobyteSchedule): ReadBackup {
  const lastAt = s.lastBackupAt ? new Date(s.lastBackupAt) : null
  // una copia parada a mano queda como «warning», pero no hay copia
  const stopped = s.lastBackupStatus === 'warning' && /stopped|cancel/i.test(s.lastBackupError ?? '')
  const good = lastAt && !stopped && (s.lastBackupStatus === 'success' || s.lastBackupStatus === 'warning')
  const bad = stopped || s.lastBackupStatus === 'error'
  return {
    externalId: s.shortId, kind: 'files', name: s.name, group: s.volume.name, names: [s.name, s.volume.name],
    destination: s.repository.name, schedule: s.cronExpression || null,
    status: !s.enabled ? 'disabled' : s.lastBackupStatus === 'in_progress' ? 'running' : bad ? 'error' : good ? 'ok' : 'never',
    lastAt, lastOkAt: good ? lastAt : null,
    lastError: bad || s.lastBackupStatus === 'warning' ? (stopped ? 'Se paró a mano' : s.lastBackupError?.split('\n')[0].slice(0, 300) ?? null) : null,
    covers: covers(s),
  }
}

export const readZerobyte = async (src: BackupSource) => (await getJson('Zerobyte', src, '/api/v1/backups', Schedules)).map(fromZerobyte)
