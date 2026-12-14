import { prisma } from '@/lib/prisma'
import { removeBackupStore, saveBackupStore } from '@/lib/backups/actions'
import { STORE_PROVIDER } from '@/lib/backups/rules'
import { ActionForm, ButtonLink, Card, ConfirmAction, Field, Input, Notice, Pill, SubmitButton } from '@/components/ui'
import { fmtDateTime } from '@/lib/format'

type Item = { id: string; label: string; baseUrl: string | null; config: unknown }

function StoreForm({ item }: { item?: Item }) {
  const id = item?.id ?? 'nuevo'
  const { bucket, region } = (item?.config ?? {}) as { bucket?: string; region?: string }
  const saved = item ? 'Guardada (dejar vacío)' : ''
  return (
    <ActionForm action={saveBackupStore} success="Almacén guardado y probado" className="flex flex-col gap-4">
      {item && <input type="hidden" name="id" value={item.id} />}
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Nombre" htmlFor={`${id}-label`}><Input id={`${id}-label`} name="label" placeholder="MinIO" defaultValue={item?.label} required /></Field>
        <Field label="Dirección S3" htmlFor={`${id}-url`}><Input id={`${id}-url`} name="url" type="url" placeholder="http://192.168.1.10:9000" defaultValue={item?.baseUrl ?? ''} required /></Field>
        <Field label="Bucket" htmlFor={`${id}-bucket`}><Input id={`${id}-bucket`} name="bucket" placeholder="central-copias" defaultValue={bucket} required /></Field>
        <Field label="Región (opcional)" htmlFor={`${id}-region`}><Input id={`${id}-region`} name="region" placeholder="La normal de MinIO o R2" defaultValue={region} /></Field>
        <Field label="Clave de acceso" htmlFor={`${id}-key`}><Input id={`${id}-key`} name="accessKeyId" placeholder={saved} autoComplete="off" required={!item} /></Field>
        <Field label="Clave secreta" htmlFor={`${id}-secret`}><Input id={`${id}-secret`} name="secretAccessKey" type="password" placeholder={saved} autoComplete="off" required={!item} /></Field>
      </div>
      <div className="flex justify-end"><SubmitButton pendingText="Guardando y probando…">Guardar y probar</SubmitButton></div>
    </ActionForm>
  )
}

/** Almacenes donde Central guarda la copia cifrada de su propia base de datos. */
export async function CentralBackupCard() {
  const stores = await prisma.integrationConnection.findMany({ where: { provider: STORE_PROVIDER }, select: { id: true, label: true, baseUrl: true, config: true, lastOkAt: true, lastError: true }, orderBy: { createdAt: 'asc' } })
  return (
    <Card
      title="Copia de Central"
      note="Cada día Central cifra una copia de su base de datos y la guarda en estos almacenes. Conserva 7 diarias, 4 semanales y 6 mensuales, y cada semana prueba a restaurar la última."
      action={<ButtonLink href="/respaldos" variant="ghost" size="sm">Ver respaldos</ButtonLink>}
    >
      {!process.env.CENTRAL_BACKUP_KEY && (
        <Notice tone="warn" title="Falta la clave de las copias" className="mb-6">
          Añade CENTRAL_BACKUP_KEY a las variables de Central en el LXC y reinícialo. Los pasos están en docs/DESPLIEGUE-LXC.md. Guárdala también en tu gestor de contraseñas: sin ella las copias no se pueden abrir.
        </Notice>
      )}
      <div className="flex flex-col gap-8">
        {stores.map((s) => (
          <section key={s.id} aria-label={s.label}>
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <h3 className="text-lg font-semibold">{s.label}</h3>
              {s.lastError ? <Pill tone="bad">No se puede usar</Pill> : s.lastOkAt ? <Pill tone="ok">Conectado · {fmtDateTime(s.lastOkAt)}</Pill> : <Pill>Sin probar</Pill>}
              <ConfirmAction action={removeBackupStore} fields={{ id: s.id }} title={`Quitar ${s.label}`} description="Central deja de guardar copias ahí. Las que ya hay no se borran." confirmLabel="Quitar" success="Almacén quitado">Quitar</ConfirmAction>
            </div>
            {s.lastError && <p className="mb-3 text-bad">{s.lastError}</p>}
            <StoreForm item={s} />
          </section>
        ))}
        <section aria-label="Añadir almacén">
          <h3 className="mb-3 text-lg font-semibold">Añadir almacén</h3>
          {/* con otra clave al añadir uno, el formulario vuelve a salir vacío */}
          <StoreForm key={stores.length} />
        </section>
      </div>
    </Card>
  )
}
