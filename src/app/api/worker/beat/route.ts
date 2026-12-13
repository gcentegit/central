import { z } from 'zod'
import { beatAndClaim, workerAuthorized } from '@/lib/worker'
import { JOB_TYPES } from '@/lib/worker-routing'

const Beat = z.object({
  name: z.string().regex(/^[\w.-]{1,60}$/).optional(),
  hostname: z.string().max(120).optional(),
  version: z.string().max(40).optional(),
  roots: z.array(z.string().max(500)).max(20).default([]),
  // un trabajador anterior no dice qué sabe hacer: se le entrega todo, como antes
  jobs: z.array(z.string().max(40)).max(20).optional(),
})

/** Un trabajador avisa de que está vivo, dice qué sabe hacer y recoge los trabajos pendientes. */
export async function POST(req: Request) {
  if (!workerAuthorized(req)) return new Response('No autorizado', { status: 401 })
  const r = Beat.safeParse(await req.json().catch(() => ({})))
  if (!r.success) return new Response('Latido no válido', { status: 400 })
  const { name, jobs, ...info } = r.data
  const known = jobs ? JOB_TYPES.filter((t) => jobs.includes(t)) : [...JOB_TYPES]
  return Response.json({ jobs: await beatAndClaim({ ...info, name: name ?? 'trabajador', jobs: known }) })
}
