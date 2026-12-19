'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { prisma } from './prisma'
import { requireSession } from './session'

const IdOnly = z.object({ id: z.string().min(1).max(40) })

/** Descarta un aviso: sigue en la ficha, pero ya no entra en Pendientes ni pone en rojo Uptime Kuma. */
export async function ignoreAdvisory(form: FormData) {
  await requireSession()
  const { id } = IdOnly.parse(Object.fromEntries(form))
  const a = await prisma.projectAdvisory.update({ where: { id }, data: { ignoredAt: new Date() } })
  revalidatePath(`/proyectos/${a.projectId}`)
  revalidatePath('/pendientes')
}

export async function restoreAdvisory(form: FormData) {
  await requireSession()
  const { id } = IdOnly.parse(Object.fromEntries(form))
  const a = await prisma.projectAdvisory.update({ where: { id }, data: { ignoredAt: null } })
  revalidatePath(`/proyectos/${a.projectId}`)
  revalidatePath('/pendientes')
}

/**
 * Audita ahora las dependencias del proyecto en los ámbitos que tenga: producción desde aquí (clon del repositorio) y
 * desarrollo en su carpeta; con Central en un servidor, eso último se le pide al trabajador que la tiene.
 */
export async function auditNow(form: FormData) {
  await requireSession()
  const { id } = IdOnly.parse(Object.fromEntries(form))
  const { enqueue, isRemote, workerFor } = await import('./worker')
  const { auditScopes, developmentTargets, runAudit } = await import('./audit-import')
  const scopes = (await auditScopes([id])).get(id) ?? []
  if (!scopes.length) return { error: 'El proyecto no está en producción ni tiene carpeta de desarrollo' }
  let error: string | undefined
  if (scopes.includes('development')) {
    if (isRemote()) {
      const targets = (await developmentTargets()).filter((t) => t.projectId === id).map(({ projectId, path }) => ({ projectId, path }))
      const w = targets.length ? await workerFor('audit', targets[0].path) : null
      if (w) await enqueue('audit', { targets }, w.id)
      else error = 'Ningún trabajador puede revisar la carpeta de desarrollo (míralo en Ajustes › Trabajadores)'
    } else await runAudit(undefined, [id])
  }
  if (scopes.includes('production')) await (await import('./audit-production')).auditProduction({ ids: [id] })
  await (await import('./kuma-push')).pushSecurity().catch(() => null)
  revalidatePath(`/proyectos/${id}`)
  revalidatePath('/pendientes')
  revalidatePath('/proyectos')
  if (error) return { error }
}
