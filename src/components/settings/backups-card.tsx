import { prisma } from '@/lib/prisma'
import { removeBackupConnection, saveBackupConnection } from '@/lib/backups/actions'
import { BACKUP_PROVIDERS, PROVIDER_LABEL, type BackupProvider } from '@/lib/backups/sync'
import { ActionForm, ButtonLink, Card, ConfirmAction, Field, Input, Pill, SubmitButton } from '@/components/ui'
import { fmtDateTime } from '@/lib/format'

const HELP: Record<BackupProvider, { url: string; note: string }> = {
  DOKPLOY: { url: 'https://panel.midominio.com', note: 'La clave se crea en Dokploy, en Settings › Profile › API/CLI Keys. Tiene los permisos de su usuario: Central solo lee, pero guárdala como una contraseña.' },
  ZEROBYTE: { url: 'https://copias.midominio.com', note: 'La clave se crea en Zerobyte, en los ajustes de tu usuario, apartado API keys.' },
}

/** Conexiones de lectura con los programas que hacen las copias. */
export async function BackupsCard() {
  const conns = await prisma.integrationConnection.findMany({ where: { provider: { in: [...BACKUP_PROVIDERS] } }, select: { id: true, provider: true, baseUrl: true, lastOkAt: true, lastError: true, config: true } })
  return (
    <Card
      title="Respaldos"
      note="Central mira cada hora las copias de Dokploy y Zerobyte y avisa si una falla, se retrasa o falta. Solo lee: no lanza, cambia ni borra copias."
      action={<ButtonLink href="/respaldos" variant="ghost" size="sm">Ver respaldos</ButtonLink>}
    >
      <div className="flex flex-col gap-8">
        {BACKUP_PROVIDERS.map((p) => {
          const c = conns.find((x) => x.provider === p)
          const name = PROVIDER_LABEL[p]
          const saved = c ? 'Guardada (dejar vacío)' : ''
          const access = (c?.config as { access?: boolean } | null)?.access ? 'Guardado (dejar vacío)' : ''
          return (
            <section key={p} aria-label={name}>
              <div className="mb-3 flex flex-wrap items-center gap-3">
                <h3 className="text-lg font-semibold">{name}</h3>
                {c && (c.lastError ? <Pill tone="bad">No se puede leer</Pill> : c.lastOkAt ? <Pill tone="ok">Conectado · {fmtDateTime(c.lastOkAt)}</Pill> : <Pill>Sin probar</Pill>)}
                {c && <ConfirmAction action={removeBackupConnection} fields={{ id: c.id }} title={`Quitar ${name}`} description="Central olvida la clave y las copias que leía de ahí. En el programa no cambia nada." confirmLabel="Quitar" success="Conexión quitada">Quitar</ConfirmAction>}
              </div>
              {c?.lastError && <p className="mb-3 text-bad">{c.lastError}</p>}
              <ActionForm action={saveBackupConnection} success={`${name} conectado`} className="flex flex-col gap-4">
                <input type="hidden" name="provider" value={p} />
                <div className="grid gap-4 md:grid-cols-2">
                  <Field label="Dirección" htmlFor={`${p}-url`}><Input id={`${p}-url`} name="url" type="url" placeholder={HELP[p].url} defaultValue={c?.baseUrl ?? ''} required /></Field>
                  <Field label="Clave de API" htmlFor={`${p}-key`}><Input id={`${p}-key`} name="apiKey" type="password" placeholder={saved} autoComplete="off" required={!c} /></Field>
                  <Field label="Cloudflare Access: id del token (opcional)" htmlFor={`${p}-cfid`}><Input id={`${p}-cfid`} name="cfId" placeholder={access} autoComplete="off" /></Field>
                  <Field label="Cloudflare Access: secreto (opcional)" htmlFor={`${p}-cfsecret`}><Input id={`${p}-cfsecret`} name="cfSecret" type="password" placeholder={access} autoComplete="off" /></Field>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <p className="max-w-prose text-sm text-muted">{HELP[p].note}</p>
                  <SubmitButton pendingText="Guardando y leyendo…">Guardar y probar</SubmitButton>
                </div>
              </ActionForm>
            </section>
          )
        })}
      </div>
    </Card>
  )
}
