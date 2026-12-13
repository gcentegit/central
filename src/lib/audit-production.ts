/**
 * Auditoría de lo que está en producción: clona la rama por defecto de cada repositorio, la revisa y borra el clon.
 * La hace el servidor donde corre Central (servicio «tareas», cada día, y «Auditar ahora»).
 */
import path from 'node:path'
import type { RepoRemote } from '@/generated/prisma/client'
import { auditDir } from './audit'
import { forgetOutOfScope, importAudit, PRODUCTION_WHERE } from './audit-import'
import { auditDue } from './audit-scopes'
import { withClone } from './git-clone'
import { prisma } from './prisma'
import { tokenFor } from './repo-sync'
import { findProjects } from './scanner'

async function auditOne(remotes: RepoRemote[]) {
  const usable = remotes.filter((r) => r.path)
  const r = usable.find((x) => x.name === 'origin') ?? usable[0]
  if (!r?.path) throw new Error('El proyecto no tiene un repositorio remoto del que descargar lo que está en producción')
  const token = await tokenFor(r.host, r.provider, r.path)
  // usuario que acompaña al token en https: GitHub pide uno y GitLab y Gitea otro
  const user = r.provider === 'GITHUB' ? 'x-access-token' : 'oauth2'
  return withClone({ host: r.host, path: r.path, branch: r.defaultBranch, token: token ? { user, token: token.token } : null }, async (dir, commit) => ({
    findings: await auditDir(dir),
    // el framework de lo desplegado, que puede no ser el de la carpeta de desarrollo
    framework: findProjects(path.dirname(dir), { maxDepth: 1 })[0]?.framework ?? null,
    source: [r.path, r.defaultBranch, commit].filter(Boolean).join(' · '),
  }))
}

/** Audita los proyectos en producción a los que les toca, o los indicados sin esperar a que les toque. Devuelve cuántos. */
export async function auditProduction(opts: { ids?: string[]; log?: (msg: string) => void } = {}) {
  await forgetOutOfScope()
  const projects = await prisma.project.findMany({
    where: { ...PRODUCTION_WHERE, ...(opts.ids ? { id: { in: opts.ids } } : {}) },
    select: { id: true, name: true, audits: { where: { scope: 'production' } }, remotes: { orderBy: { name: 'asc' } } },
    orderBy: { name: 'asc' },
  })
  const due = projects.filter((p) => opts.ids || auditDue(p.audits[0]))
  for (const p of due) {
    try {
      const r = await auditOne(p.remotes)
      await importAudit(p.id, 'production', r)
      opts.log?.(`${p.name}: ${r.findings.length} vulnerabilidades (${r.source})`)
    } catch (e) {
      await importAudit(p.id, 'production', { error: (e as Error).message })
      opts.log?.(`${p.name}: ${(e as Error).message}`)
    }
  }
  return due.length
}
