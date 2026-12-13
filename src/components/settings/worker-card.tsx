import { prisma } from '@/lib/prisma'
import { listWorkers } from '@/lib/worker'
import { Card, Empty, Pill, Table } from '@/components/ui'
import { ago, fmtDateTime } from '@/lib/format'

const TYPE = { assistant: 'Asistente de presupuestos', scan: 'Escaneo de carpetas', audit: 'Revisión de dependencias', worktree: 'Limpieza de worktrees' } as Record<string, string>
const STATUS = { pending: ['En cola', 'muted'], running: ['En marcha', 'accent'], done: ['Hecho', 'ok'], error: ['Error', 'bad'] } as const

/** Con Central en producción: qué trabajadores hay, si están conectados, qué saben hacer y los últimos trabajos. */
export async function WorkerCard() {
  const [workers, jobs] = await Promise.all([listWorkers(), prisma.workerJob.findMany({ orderBy: { createdAt: 'desc' }, take: 8 })])
  return (
    <Card title="Trabajadores" className="xl:col-span-2"
      note="Lo que necesita las carpetas de los proyectos lo hace un trabajador en el equipo que las tiene: solo sale de él hacia Central, recoge los trabajos que sabe hacer y devuelve el resultado.">
      {workers.length === 0 ? (
        <Empty title="Ningún trabajador conectado">Instálalo en el equipo que tiene las carpetas con <code className="font-mono">sudo scripts/trabajador-linux.sh instalar</code>.</Empty>
      ) : (
        <ul className="mb-6 grid gap-3">
          {workers.map((w) => (
            <li key={w.id} className="rounded-2xl border border-line px-5 py-4">
              <div className="flex flex-wrap items-center gap-3">
                <p className="font-semibold">{w.id}</p>
                {w.online ? <Pill tone="ok">Conectado</Pill> : <Pill tone="warn">Sin conexión · visto {ago(w.lastSeenAt)}</Pill>}
              </div>
              <p className="mt-1 text-sm text-muted">{w.jobs.length ? w.jobs.map((j) => TYPE[j] ?? j).join(' · ') : 'No puede hacer ningún trabajo: revisa sus carpetas'}</p>
              {w.roots.length
                ? <ul className="mt-2 list-disc pl-6 font-mono text-sm">{w.roots.map((r) => <li key={r} className="break-all">{r}</li>)}</ul>
                : <p className="mt-2 text-sm text-muted">Sin carpetas. Se eligen en ese equipo, con <code className="font-mono">CENTRAL_WORKER_ROOTS</code>; desde aquí no se pueden cambiar.</p>}
            </li>
          ))}
        </ul>
      )}
      {jobs.length > 0 && (
        <Table head={['Trabajo', 'Trabajador', 'Estado', 'Pedido', 'Detalle']}>
          {jobs.map((j) => {
            const [label, tone] = STATUS[j.status as keyof typeof STATUS] ?? [j.status, 'muted']
            return (
              <tr key={j.id}>
                <td>{TYPE[j.type] ?? j.type}</td>
                <td className="text-sm text-muted">{j.worker ?? '—'}</td>
                <td><Pill tone={tone}>{label}</Pill></td>
                <td className="whitespace-nowrap text-muted">{fmtDateTime(j.createdAt)}</td>
                <td className="text-sm text-muted">{j.error ?? (j.finishedAt && j.startedAt ? `${Math.round((j.finishedAt.getTime() - j.startedAt.getTime()) / 1000)} s` : '—')}</td>
              </tr>
            )
          })}
        </Table>
      )}
    </Card>
  )
}
