import Link from 'next/link'
import type { Backup } from '@/generated/prisma/client'
import { setBackupProject, testBackupNow } from '@/lib/backups/actions'
import { backupState } from '@/lib/backups/rules'
import { ActionForm, InlineField, Pill, SubmitButton, Table, type Option } from '@/components/ui'
import { fmtBytes, fmtDateTime } from '@/lib/format'

export type BackupItem = Backup & { connection: { label: string; lastOkAt: Date | null }; project?: { id: string; name: string } | null }
const KIND: Record<string, string> = { database: 'Base de datos', volume: 'Volumen', files: 'Ficheros' }

const TEST = { ok: { tone: 'ok', label: 'Correcta' }, error: { tone: 'bad', label: 'No se restaura' }, skipped: { tone: 'muted', label: 'No se puede probar' } } as const

/** Resultado de la última prueba de restauración; solo en bases de datos. */
function RestoreTest({ b, action }: { b: BackupItem; action: boolean }) {
  if (b.kind !== 'database' || b.status === 'missing' || b.status === 'disabled') return <>—</>
  if (b.engine !== 'postgres') return <span className="text-sm text-muted">Solo se prueba Postgres</span>
  const t = b.testStatus ? TEST[b.testStatus as keyof typeof TEST] : null
  const info = b.testInfo as { tables?: number; rows?: number } | null
  return (
    <div className="flex flex-col items-start gap-1">
      {t ? <Pill tone={t.tone}>{t.label}</Pill> : <span className="text-muted">Sin probar</span>}
      {t && <p className="text-sm text-muted">{b.testStatus === 'ok' ? `${info?.tables} ${info?.tables === 1 ? 'tabla' : 'tablas'}, ${info?.rows?.toLocaleString('es-ES')} filas` : b.testError} · {fmtDateTime(b.testedAt)}</p>}
      {action && b.lastOkAt && <ActionForm action={testBackupNow} success="La copia se restaura bien"><input type="hidden" name="id" value={b.id} /><SubmitButton variant="ghost" size="sm" pendingText="Restaurando…" className="-ml-3">Probar ahora</SubmitButton></ActionForm>}
    </div>
  )
}

/** Copias con su estado. Con `projects` se puede elegir a qué proyecto pertenece cada una. */
export function BackupsTable({ items, projects }: { items: BackupItem[]; projects?: Option[] }) {
  return (
    <Table head={['Qué', 'Estado', 'Última copia buena', 'Restauración', 'Destino', ...(projects ? ['Proyecto'] : [])]}>
      {items.map((b) => {
        const st = backupState(b, b.connection.lastOkAt)
        return (
          <tr key={b.id}>
            <td className="min-w-36">
              <span className="font-semibold">{b.name}</span>
              <p className="text-sm text-muted">{[b.connection.label, KIND[b.kind], b.engine, b.group].filter(Boolean).join(' · ')}</p>
            </td>
            <td className="min-w-36"><Pill tone={st.tone}>{st.label}</Pill>{(st.alert || b.lastError) && <p className="mt-1 text-sm text-muted">{st.alert?.detail ?? b.lastError}</p>}</td>
            <td className="whitespace-nowrap">{fmtDateTime(b.lastOkAt)}{b.size != null && <p className="num text-sm text-muted">{fmtBytes(Number(b.size))}</p>}</td>
            <td className="min-w-36"><RestoreTest b={b} action={!!projects} /></td>
            <td>{b.destination ?? '—'}</td>
            {projects && <td className="min-w-32"><InlineField action={setBackupProject} fields={{ id: b.id }} label="Proyecto" hideLabel kind="combobox" allowCustom={false} options={projects} value={b.projectId ?? ''} placeholder="Elegir" display={b.project ? <Link href={`/proyectos/${b.project.id}`} className="text-accent-strong hover:underline">{b.project.name}</Link> : undefined} success="Proyecto guardado" /></td>}
          </tr>
        )
      })}
    </Table>
  )
}
