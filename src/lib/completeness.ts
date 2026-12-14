/**
 * Reglas de "información pendiente" de un proyecto.
 * Un único sitio para decidir qué falta: el contador de la navegación, la página Pendientes
 * y el aviso de la ficha usan esto. Para pedir un dato nuevo, añade una regla aquí.
 */
import type { DeployStatus, Platform, Prisma, ProjectKind, ProjectStatus, ProjectType } from '@/generated/prisma/client'
import { SCOPE_LABEL, SCOPES } from './audit-scopes'
import { backupState, testAlert, type BackupRow } from './backups/rules'

export interface ProjectForCheck {
  kind: ProjectKind
  status: ProjectStatus
  reviewedAt: Date | null
  deployStatus: DeployStatus
  clientId: string | null
  description: string | null
  phase: string | null
  hosting: string | null
  type: ProjectType | null
  platform: Platform | null
  parentId: string | null
  repoUrl: string | null
  _count: { services: number }
  /** Solo las que obligan a actualizar (ALERT_WHERE). */
  advisories: { scope: string }[]
  backups: (BackupRow & { testStatus: string | null; testError: string | null } & { connection: { lastOkAt: Date | null } })[]
  /** Bases de datos SQLite sin copia. */
  sqliteFiles: { id: string }[]
}

/** Herramientas que se instalan (utilidades de escritorio, MCP, CLI, librerías, skills, agentes, plantillas): sin dominios ni descripción obligatoria. */
export const TOOL_TYPES: ProjectType[] = ['DESKTOP_APP', 'LIBRARY', 'MCP', 'CLI', 'SKILL', 'AGENT', 'AGENT_PLUGIN', 'TEMPLATE']
/** Tipos que no se despliegan por sí mismos: no se les pide despliegue, hosting ni servicios. */
export const NOT_DEPLOYED_TYPES: ProjectType[] = ['ADDON', 'PLUGIN', 'CONTENT', ...TOOL_TYPES]

/** Vulnerabilidades que obligan a actualizar: críticas o altas, no de herramientas de desarrollo (devDependencies), con versión corregida, ni resueltas ni ignoradas.
 *  Las mismas ponen en rojo el monitor «dependencias» de Uptime Kuma. */
export const ALERT_WHERE = {
  resolvedAt: null, ignoredAt: null, dev: false, severity: { in: ['critical', 'high'] }, fixedIn: { not: null },
} satisfies Prisma.ProjectAdvisoryWhereInput

export interface Issue {
  key: string
  label: string
}

export function projectIssues(p: ProjectForCheck): Issue[] {
  const out: Issue[] = []
  const deployable = !p.type || !NOT_DEPLOYED_TYPES.includes(p.type)
  const live = p.deployStatus === 'PRODUCTION' || p.deployStatus === 'STAGING'
  if (!p.reviewedAt) out.push({ key: 'new', label: 'Proyecto nuevo sin revisar' })
  if (!p.repoUrl && (p.status === 'ACTIVE' || p.status === 'MAINTENANCE')) out.push({ key: 'remote', label: 'Sin copia fuera del disco: no tiene remoto' })
  if (!p.type) out.push({ key: 'type', label: 'Falta el tipo de proyecto' })
  if (p.type === 'ADDON' && !p.parentId) out.push({ key: 'parent', label: 'Addon sin sistema al que pertenece' })
  if (p.type === 'PLUGIN' && !p.platform) out.push({ key: 'platform', label: 'Plugin sin plataforma' })
  if (deployable && p.deployStatus === 'UNKNOWN') out.push({ key: 'deploy', label: 'Falta indicar si está desplegado' })
  if (deployable && live && p._count.services === 0) out.push({ key: 'services', label: 'Faltan los dominios y servicios' })
  if (deployable && live && !p.hosting) out.push({ key: 'hosting', label: 'Falta dónde está alojado' })
  for (const scope of SCOPES) {
    const n = p.advisories.filter((a) => a.scope === scope).length
    if (n) out.push({ key: `advisories-${scope}`, label: `${SCOPE_LABEL[scope]}: ${n === 1 ? 'una vulnerabilidad grave' : `${n} vulnerabilidades graves`} por actualizar` })
  }
  const bad = p.backups.map((b) => ({ b, alert: backupState(b, b.connection.lastOkAt).alert })).filter((x) => x.alert)
  const bare = bad.filter((x) => x.b.status === 'missing').length + p.sqliteFiles.length
  const failing = bad.filter((x) => x.b.status !== 'missing').length
  const broken = p.backups.filter((b) => testAlert(b)).length
  if (bare) out.push({ key: 'backup-missing', label: bare === 1 ? 'Una base de datos sin respaldo' : `${bare} bases de datos sin respaldo` })
  if (failing) out.push({ key: 'backup-failing', label: failing === 1 ? 'Un respaldo fallido o atrasado' : `${failing} respaldos fallidos o atrasados` })
  if (broken) out.push({ key: 'backup-restore', label: broken === 1 ? 'Un respaldo que no se puede restaurar' : `${broken} respaldos que no se pueden restaurar` })
  if (p.kind === 'CLIENT' && !p.clientId) out.push({ key: 'client', label: 'Falta el cliente' })
  if (!p.phase) out.push({ key: 'phase', label: 'Falta la fase' })
  if (!p.description && !(p.type && TOOL_TYPES.includes(p.type))) out.push({ key: 'description', label: 'Falta una descripción' })
  return out
}

/** Proyectos que generan avisos: de clientes o propios y no archivados. */
export const NEEDS_INFO_WHERE = { excluded: false, goneAt: null, kind: { in: ['CLIENT', 'OWN'] }, status: { not: 'ARCHIVED' } } satisfies Prisma.ProjectWhereInput

/** Lo que hace falta de los respaldos para saber si están bien. */
export const BACKUP_CHECK = {
  backups: { select: { status: true, schedule: true, lastOkAt: true, lastError: true, firstSeenAt: true, testStatus: true, testError: true, connection: { select: { lastOkAt: true } } } },
  sqliteFiles: { where: { coveredBy: null, ignoredAt: null }, select: { id: true } },
} as const satisfies Prisma.ProjectSelect

export const CHECK_SELECT = {
  id: true, name: true, kind: true, status: true, reviewedAt: true, deployStatus: true, clientId: true,
  description: true, phase: true, hosting: true, type: true, platform: true, parentId: true, suggestedType: true, repoUrl: true, lastActivityAt: true, createdAt: true,
  client: { select: { name: true } },
  _count: { select: { services: true } },
  ...BACKUP_CHECK,
  advisories: { where: ALERT_WHERE, select: { scope: true } },
} as const satisfies Prisma.ProjectSelect

export const DEPLOY_LABEL = {
  UNKNOWN: 'Sin indicar', NOT_DEPLOYED: 'Sin desplegar', STAGING: 'En pruebas', PRODUCTION: 'En producción', RETIRED: 'Retirado',
} as const
