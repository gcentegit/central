import Link from 'next/link'
import { DatabaseBackup, RefreshCw, Search } from 'lucide-react'
import { prisma } from '@/lib/prisma'
import { requireSession } from '@/lib/session'
import { backupCentralNow, readBackupsNow, scanSqliteNow } from '@/lib/backups/actions'
import { backupState, STORE_PROVIDER, testAlert } from '@/lib/backups/rules'
import { BACKUP_PROVIDERS } from '@/lib/backups/sync'
import { BackupsTable } from '@/components/backups/backups-table'
import { SqliteTable } from '@/components/backups/sqlite-table'
import { ActionForm, ButtonLink, Card, Empty, Notice, PageTitle, Stat, SubmitButton } from '@/components/ui'
import { fmtDateTime } from '@/lib/format'

export const dynamic = 'force-dynamic'

const WEIGHT = { bad: 0, warn: 1, muted: 2, ok: 3 }

export default async function BackupsPage() {
  await requireSession()
  const [all, rows, files, servers, projects] = await Promise.all([
    prisma.integrationConnection.findMany({ where: { provider: { in: [...BACKUP_PROVIDERS, STORE_PROVIDER] } }, select: { id: true, provider: true, label: true, lastError: true, lastOkAt: true } }),
    prisma.backup.findMany({ include: { connection: { select: { label: true, lastOkAt: true } }, project: { select: { id: true, name: true } } }, orderBy: [{ name: 'asc' }, { destination: 'asc' }] }),
    prisma.sqliteFile.findMany({ include: { server: { select: { name: true } } }, orderBy: [{ server: { name: 'asc' } }, { path: 'asc' }] }),
    prisma.server.findMany({ select: { id: true, name: true, sqliteAt: true, sqliteError: true }, orderBy: { name: 'asc' } }),
    prisma.project.findMany({ where: { excluded: false }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ])
  const conns = all.filter((c) => c.provider !== STORE_PROVIDER)
  const stores = all.length - conns.length
  const tone = (b: (typeof rows)[number]) => (testAlert(b) ? 'bad' as const : backupState(b, b.connection.lastOkAt).tone)
  const backups = [...rows].sort((a, b) => WEIGHT[tone(a)] - WEIGHT[tone(b)])
  // primero las que no tienen copia; al final las ignoradas
  const rank = (f: (typeof files)[number]) => (f.ignoredAt ? 2 : f.coveredBy ? 1 : 0)
  const sqlite = [...files].sort((a, b) => rank(a) - rank(b))
  const bad = rows.filter((b) => testAlert(b) || backupState(b, b.connection.lastOkAt).alert).length
  const bare = files.filter((f) => rank(f) === 0).length
  return (
    <>
      <PageTitle
        title="Respaldos"
        sub="Copias de Dokploy, Zerobyte y del propio Central, y bases de datos SQLite de tus servidores."
        action={<div className="flex flex-wrap gap-3">
          {stores > 0 && <ActionForm action={backupCentralNow} success="Copia de Central guardada"><SubmitButton variant="secondary" pendingText="Copiando…"><DatabaseBackup className="size-5" aria-hidden />Copiar Central</SubmitButton></ActionForm>}
          {conns.length > 0 && <ActionForm action={readBackupsNow} success="Copias leídas"><SubmitButton variant="secondary" pendingText="Leyendo…"><RefreshCw className="size-5" aria-hidden />Leer ahora</SubmitButton></ActionForm>}
        </div>}
      />
      {!stores && (
        <Notice tone="warn" title="Central no tiene copia de su base de datos" className="mb-6" action={<ButtonLink href="/ajustes" variant="secondary">Ir a Ajustes</ButtonLink>}>
          Conecta MinIO, R2 u otro almacén S3 en Ajustes › Copia de Central y se guardará una cifrada cada día.
        </Notice>
      )}
      {all.filter((c) => c.lastError).map((c) => (
        <Notice key={c.id} tone="warn" title={`Central no puede ${c.provider === STORE_PROVIDER ? 'usar' : 'leer'} ${c.label}`} className="mb-6" action={<ButtonLink href="/ajustes" variant="secondary">Ir a Ajustes</ButtonLink>}>
          {c.lastError}. {c.lastOkAt ? `Lo que ves es de la última lectura buena: ${fmtDateTime(c.lastOkAt)}.` : ''}
        </Notice>
      ))}
      {(rows.length > 0 || files.length > 0) && (
        <div className="mb-6 grid gap-4 sm:grid-cols-3">
          <Stat label="Al día" value={rows.filter((b) => tone(b) === 'ok').length} tone="ok" />
          <Stat label="Copias que atender" value={bad} tone={bad ? 'bad' : undefined} />
          <Stat label="SQLite sin copia" value={bare} tone={bare ? 'warn' : undefined} />
        </div>
      )}
      <div className="flex flex-col gap-6">
        <Card title="Copias" note="Se leen cada hora. En las bases de datos, Central comprueba además que el fichero esté en su destino y, cada semana, que se pueda restaurar. El proyecto se reconoce solo; si no acierta, elígelo tú.">
          {backups.length ? <BackupsTable items={backups} projects={[{ value: '', label: 'Ninguno' }, ...projects.map((p) => ({ value: p.id, label: p.name }))]} /> : (
            <Empty title={conns.length ? 'No hay copias configuradas' : 'Sin conectar todavía'}>
              {conns.length ? 'Ni Dokploy ni Zerobyte tienen copias que Central pueda ver con esas claves.' : <>Conecta Dokploy y Zerobyte en <Link href="/ajustes" className="text-accent-strong hover:underline">Ajustes</Link> con una clave de API de cada uno.</>}
            </Empty>
          )}
        </Card>
        <Card
          title="Bases de datos SQLite"
          note="Ficheros que usan los contenedores de tus servidores, buscados una vez al día. Tienen copia si los cubre un volumen de Dokploy o una carpeta de Zerobyte."
          action={servers.length > 0 && <ActionForm action={scanSqliteNow} success="Búsqueda terminada"><SubmitButton variant="secondary" size="sm" pendingText="Buscando…"><Search className="size-4" aria-hidden />Buscar ahora</SubmitButton></ActionForm>}
        >
          {servers.filter((s) => s.sqliteError).map((s) => (
            <Notice key={s.id} tone="info" title={`${s.name}: sin dato`} className="mb-5" action={<ButtonLink href={`/servidores/${s.id}`} variant="secondary">Ver servidor</ButtonLink>}>{s.sqliteError}</Notice>
          ))}
          {sqlite.length ? <SqliteTable items={sqlite} /> : <Empty title={servers.some((s) => s.sqliteAt && !s.sqliteError) ? 'Ninguna encontrada' : 'Sin buscar todavía'}>{servers.length ? 'Central mira los volúmenes y carpetas de los contenedores de cada servidor conectado.' : 'Conecta antes un servidor en Servidores.'}</Empty>}
        </Card>
      </div>
    </>
  )
}
