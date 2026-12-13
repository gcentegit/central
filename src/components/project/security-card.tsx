import { auditNow, ignoreAdvisory, restoreAdvisory } from '@/lib/audit-actions'
import { ActionForm, Card, ConfirmAction, Empty, Notice, Pill, SubmitButton, Table, Tabs, type Tone } from '@/components/ui'
import { ago } from '@/lib/format'
import { auditIssueMarkdown } from '@/lib/audit-markdown'
import { SCOPE_LABEL, type Scope } from '@/lib/audit-scopes'
import { AuditIssueButtons } from './audit-issue-buttons'

type Advisory = {
  id: string; scope: string; advisoryId: string; package: string; ecosystem: string; installed: string; fixedIn: string | null
  severity: string; summary: string | null; url: string | null; dev: boolean; lockfile: string | null; firstSeenAt: Date; ignoredAt: Date | null
}

const SEVERITY: Record<string, { label: string; tone: Tone }> = {
  critical: { label: 'Crítica', tone: 'bad' }, high: { label: 'Alta', tone: 'bad' }, moderate: { label: 'Media', tone: 'warn' },
  low: { label: 'Baja', tone: 'muted' }, unknown: { label: 'Sin valorar', tone: 'muted' },
}

type Audit = { scope: string; auditedAt: Date | null; error: string | null; source: string | null }
type Props = { projectId: string; projectName: string; scopes: Scope[]; audits: Audit[]; advisories: Advisory[] }

const ORIGIN: Record<Scope, string> = { production: 'Lo publicado en la rama principal del repositorio.', development: 'Lo que hay en la carpeta de desarrollo.' }
const grave = (a: Advisory) => !a.ignoredAt && ['critical', 'high'].includes(a.severity)

/** Vulnerabilidades de las dependencias (osv-scanner) y rama del framework sin soporte: producción y desarrollo por separado. */
export function SecurityCard({ projectId, projectName, scopes, audits, advisories }: Props) {
  const tabs = scopes.map((scope) => {
    const found = advisories.filter((a) => a.scope === scope)
    const open = found.filter((a) => !a.ignoredAt).length
    return {
      value: scope,
      label: <>{SCOPE_LABEL[scope]}{open > 0 && <Pill tone={found.some(grave) ? 'bad' : 'muted'}>{open}</Pill>}</>,
      content: <ScopePanel projectName={projectName} scope={scope} audit={audits.find((a) => a.scope === scope)} advisories={found} />,
    }
  })
  return (
    <Card
      title="Seguridad"
      note="Vulnerabilidades de las dependencias y soporte del framework. Las críticas y altas con versión corregida avisan en la campana, en Pendientes y en Uptime Kuma."
      className="xl:col-span-3"
    >
      <Tabs tabs={tabs} />
      <div className="mt-6">
        <ActionForm action={auditNow} success={scopes.includes('development') ? 'Auditoría pedida: la de desarrollo puede tardar un minuto en verse' : 'Auditoría hecha'}>
          <input type="hidden" name="id" value={projectId} />
          <SubmitButton variant="secondary" pendingText="Auditando…">Auditar ahora</SubmitButton>
        </ActionForm>
      </div>
    </Card>
  )
}

function ScopePanel({ projectName, scope, audit, advisories }: { projectName: string; scope: Scope; audit?: Audit; advisories: Advisory[] }) {
  const auditedAt = audit?.auditedAt ?? null
  return (
    <>
      <p className="mb-5 text-muted">
        {ORIGIN[scope]} {auditedAt ? `Última auditoría ${ago(auditedAt)}.` : 'Todavía sin auditar.'}
        {auditedAt && audit?.source && <code className="mt-1 block break-all font-mono text-sm">{audit.source}</code>}
      </p>
      {audit?.error && <Notice tone="warn" title="La última auditoría ha fallado" className="mb-5">{audit.error}</Notice>}
      {advisories.length === 0 ? (
        <Empty title={auditedAt ? 'Sin vulnerabilidades conocidas' : 'Sin auditar todavía'}>
          {auditedAt ? 'Las dependencias de sus lockfiles no tienen avisos abiertos.' : 'Se audita una vez al día; puedes hacerlo ahora.'}
        </Empty>
      ) : (
        <Table head={['Paquete', 'Instalada', 'Corregida en', 'Gravedad', 'Aviso', '']}>
          {advisories.map((a) => {
            const sev = SEVERITY[a.severity] ?? SEVERITY.unknown
            return (
              <tr key={a.id} className={a.ignoredAt ? 'opacity-60' : undefined}>
                <td>
                  <span className="font-semibold">{a.package}</span>
                  <span className="ml-2 text-sm text-muted">{a.lockfile ?? a.ecosystem}{a.dev ? ' · solo para desarrollar' : ''}</span>
                </td>
                <td className="num">{a.installed}</td>
                <td className="num">{a.fixedIn ?? '—'}</td>
                <td><Pill tone={a.ignoredAt ? 'muted' : sev.tone}>{a.ignoredAt ? 'Ignorada' : sev.label}</Pill></td>
                <td className="min-w-64">
                  {a.url ? <a href={a.url} target="_blank" rel="noreferrer" className="font-semibold text-accent-strong hover:underline">{a.advisoryId}</a> : a.advisoryId}
                  {a.summary && <p className="text-sm text-muted">{a.summary}</p>}
                  <p className="text-sm text-muted">Visto {ago(a.firstSeenAt)}</p>
                </td>
                <td className="text-right">
                  {a.ignoredAt ? (
                    <ActionForm action={restoreAdvisory} success="Aviso restaurado"><input type="hidden" name="id" value={a.id} /><SubmitButton variant="ghost" size="sm">Restaurar</SubmitButton></ActionForm>
                  ) : (
                    <ConfirmAction action={ignoreAdvisory} fields={{ id: a.id }} title="Ignorar este aviso" description={`${a.advisoryId} en ${a.package} ${a.installed} seguirá en la lista, pero ya no avisará en Pendientes ni en Uptime Kuma.`} confirmLabel="Ignorar" success="Aviso ignorado">Ignorar</ConfirmAction>
                  )}
                </td>
              </tr>
            )
          })}
        </Table>
      )}
      {advisories.some((a) => !a.ignoredAt) && (
        <div className="mt-6 flex flex-wrap gap-3">
          <AuditIssueButtons markdown={auditIssueMarkdown(projectName, scope, auditedAt, advisories)} fileName={`seguridad-${scope === 'production' ? 'produccion' : 'desarrollo'}-${projectName.replace(/[^A-Za-z0-9._-]/g, '-')}.md`} />
        </div>
      )}
    </>
  )
}
