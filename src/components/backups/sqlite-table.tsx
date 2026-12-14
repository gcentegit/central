import type { SqliteFile } from '@/generated/prisma/client'
import { setSqliteIgnored } from '@/lib/backups/actions'
import { ActionForm, ConfirmAction, Pill, SubmitButton, Table } from '@/components/ui'
import { ago, fmtBytes } from '@/lib/format'

export type SqliteItem = SqliteFile & { server: { name: string } }

/** Bases de datos SQLite de los servidores y qué copia las protege. */
export function SqliteTable({ items }: { items: SqliteItem[] }) {
  return (
    <Table head={['Fichero', 'Copia', 'Tamaño', 'Último cambio', '']}>
      {items.map((f) => (
        <tr key={f.id} className={f.ignoredAt ? 'opacity-60' : undefined}>
          <td className="min-w-72"><code className="break-all font-mono text-sm">{f.path}</code><p className="text-sm text-muted">{[f.server.name, f.container].filter(Boolean).join(' · ')}</p></td>
          <td className="min-w-40">{f.coveredBy ? <><Pill tone="ok">Con copia</Pill><p className="mt-1 text-sm text-muted">{f.coveredBy}</p></> : <Pill tone={f.ignoredAt ? 'muted' : 'warn'}>{f.ignoredAt ? 'Ignorada' : 'Sin copia'}</Pill>}</td>
          <td className="num whitespace-nowrap">{fmtBytes(Number(f.size))}</td>
          <td className="whitespace-nowrap text-muted">{ago(f.modifiedAt)}</td>
          <td className="text-right">
            {f.ignoredAt ? (
              <ActionForm action={setSqliteIgnored} success="Aviso restaurado"><input type="hidden" name="id" value={f.id} /><SubmitButton variant="ghost" size="sm">Restaurar</SubmitButton></ActionForm>
            ) : !f.coveredBy && (
              <ConfirmAction action={setSqliteIgnored} fields={{ id: f.id, ignore: '1' }} title="No avisar de este fichero" description="Seguirá en la lista, pero no contará como base de datos sin copia. Para cachés, pruebas o datos que se pueden volver a generar." confirmLabel="No avisar" success="Fichero ignorado">Ignorar</ConfirmAction>
            )}
          </td>
        </tr>
      ))}
    </Table>
  )
}
