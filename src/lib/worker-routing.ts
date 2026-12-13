/** A qué trabajador le toca cada trabajo, según lo que sabe hacer y las carpetas que ve. Sin base de datos ni Next. */
import path from 'node:path'

/** Tipos de trabajo que un trabajador puede saber hacer; ningún otro se acepta. */
export const JOB_TYPES = ['assistant', 'scan', 'audit', 'worktree'] as const
export type JobType = (typeof JOB_TYPES)[number]

export type WorkerInfo = { id: string; jobs: string[]; roots: string[]; online: boolean }

/** ¿Está la ruta dentro de alguna de las carpetas (o es una de ellas)? Solo rutas absolutas sin «..». */
export function insideRoots(p: string, roots: string[]) {
  if (!path.isAbsolute(p) || p.split('/').includes('..')) return false
  return roots.some((r) => { const root = r.replace(/\/+$/, ''); return p === root || p.startsWith(`${root}/`) })
}

/** Trabajador que sabe hacer el trabajo y, si se da una ruta, la ve. Antes uno conectado que uno apagado. */
export function pickWorker<W extends WorkerInfo>(workers: W[], type: JobType, p?: string): W | null {
  const able = workers.filter((w) => w.jobs.includes(type) && (!p || insideRoots(p, w.roots)))
  return able.find((w) => w.online) ?? able[0] ?? null
}
