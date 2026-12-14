import type { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/prisma'
import { Card } from '@/components/ui'
import { BackupsTable } from './backups-table'
import { SqliteTable } from './sqlite-table'

/** Tarjeta «Respaldos» de la ficha de un proyecto o de un servidor; no sale si no hay nada que enseñar. */
export async function BackupsSection({ projectId, serverId, className }: { projectId?: string; serverId?: string; className?: string }) {
  const where = (projectId ? { projectId } : { serverId }) satisfies Prisma.BackupWhereInput & Prisma.SqliteFileWhereInput
  const [backups, files] = await Promise.all([
    prisma.backup.findMany({ where, include: { connection: { select: { label: true, lastOkAt: true } } }, orderBy: [{ name: 'asc' }, { destination: 'asc' }] }),
    prisma.sqliteFile.findMany({ where, include: { server: { select: { name: true } } }, orderBy: [{ path: 'asc' }] }),
  ])
  if (!backups.length && !files.length) return null
  return (
    <Card title="Respaldos" note="Copias de Dokploy y Zerobyte, leídas cada hora y probadas cada semana si son de Postgres, y bases de datos SQLite de los contenedores, buscadas cada día." className={className}>
      {backups.length > 0 && <BackupsTable items={backups} />}
      {files.length > 0 && <div className={backups.length ? 'mt-6' : undefined}><h3 className="mb-2 text-lg font-semibold">Bases de datos SQLite</h3><SqliteTable items={files} /></div>}
    </Card>
  )
}
