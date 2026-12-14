/**
 * Centro de alertas: todo lo que hay que atender en webs, certificados, servidores, dependencias y respaldos, calculado al momento
 * con los datos que ya guarda Central. Un único sitio para decidir qué es alerta: la campana y /alertas usan esto.
 */
import { ALERT_WHERE } from './completeness'
import { AUDIT_WHERE, auditScopes } from './audit-import'
import { auditStale, SCOPE_LABEL } from './audit-scopes'
import { backupState, STORE_PROVIDER, testAlert, UNREAD_MS } from './backups/rules'
import { BACKUP_PROVIDERS } from './backups/sync'
import { prisma } from './prisma'
import { visibleStatus } from './servers/collect'
import type { Snapshot } from './servers/snapshot'

export type AlertKind = 'web' | 'ssl' | 'server' | 'patches' | 'deps' | 'backup'
export type AlertLevel = 'critical' | 'warning'
/** Comando para arreglar lo que falta, cuando la alerta va por comprobaciones de protección. */
export type AlertFix = { detail: string; fix: string | null }
export type Alert = { key: string; kind: AlertKind; level: AlertLevel; title: string; detail: string; href: string; at: Date | null; fixes?: AlertFix[] }

export const ALERT_KIND_LABEL: Record<AlertKind, string> = { web: 'Webs', ssl: 'Certificados', server: 'Servidores', patches: 'Parches', deps: 'Dependencias', backup: 'Respaldos' }

/** Mismo umbral de web lenta que la tarjeta «Webs» de Servidores. */
export const SLOW_MS = 1500
const host = (u: string) => u.replace(/^https?:\/\//, '').replace(/\/$/, '')

async function webAlerts(): Promise<Alert[]> {
  const sites = await prisma.website.findMany({
    where: { monitored: true },
    select: { id: true, url: true, label: true, lastStatus: true, lastMs: true, lastCode: true, lastCheckedAt: true, kumaStatus: true, kumaMs: true, kumaCheckedAt: true, sslDaysLeft: true, projectId: true },
  })
  const out: Alert[] = []
  for (const s of sites) {
    const name = s.label ?? host(s.url)
    const href = s.projectId ? `/proyectos/${s.projectId}` : '/webs'
    const at = s.kumaCheckedAt ?? s.lastCheckedAt
    // Uptime Kuma manda si tiene dato; si no, la comprobación propia
    const up = s.kumaStatus ? s.kumaStatus === 'up' : s.lastStatus ? s.lastStatus === 'up' : null
    const ms = s.kumaMs ?? s.lastMs
    if (up === false) out.push({ key: `web-down-${s.id}`, kind: 'web', level: 'critical', title: name, detail: `Caída${s.lastCode ? ` (código ${s.lastCode})` : ''}`, href, at })
    else if (up && ms != null && ms > SLOW_MS) out.push({ key: `web-slow-${s.id}`, kind: 'web', level: 'warning', title: name, detail: `Lenta: ${ms} ms`, href, at })
    if (s.sslDaysLeft != null && s.sslDaysLeft <= 14) {
      out.push({ key: `ssl-${s.id}`, kind: 'ssl', level: s.sslDaysLeft <= 3 ? 'critical' : 'warning', title: name, detail: s.sslDaysLeft < 0 ? 'Certificado caducado' : `El certificado caduca en ${s.sslDaysLeft} días`, href, at: s.kumaCheckedAt })
    }
  }
  return out
}

const CARD_LABEL: Record<string, string> = {
  cpu: 'CPU', memory: 'memoria', disk: 'disco', webs: 'webs', certificate: 'certificado', sessions: 'sesiones extrañas',
  attempts: 'intentos de acceso', banned: 'IPs bloqueadas', ports: 'puertos abiertos', maintenance: 'mantenimiento', services: 'servicios',
}

/** Por qué está en rojo un servidor: las tarjetas en rojo de su última lectura, con el detalle que más ayuda. */
function redReasons(snap: Snapshot | null) {
  if (!snap) return []
  const c = snap.cards
  const out = Object.entries(c).filter(([, v]) => v?.level === 'red').map(([k]) => {
    if (k === 'ports' && c.ports) return `puertos abiertos a Internet de más (${c.ports.odd.join(', ')})`
    if (k === 'services' && c.services) return `servicios caídos (${c.services.down.join(', ')})`
    if (k === 'cpu' && c.cpu) return `CPU al ${Math.round(c.cpu.pct)} %`
    if (k === 'memory' && c.memory) return `memoria al ${Math.round(c.memory.pct)} %`
    if (k === 'disk' && c.disk) return `disco al ${Math.round(c.disk.pct)} %`
    return CARD_LABEL[k] ?? k
  })
  if (snap.protection?.level === 'red') out.push('protección crítica sin hacer')
  return out
}

async function serverAlertsList(): Promise<Alert[]> {
  const servers = await prisma.server.findMany({
    select: { id: true, name: true, status: true, error: true, lastOkAt: true, lastAttemptAt: true, intervalSec: true, snapshot: true, checks: { where: { ok: false }, select: { detail: true, fix: true } } },
  })
  const out: Alert[] = []
  for (const s of servers) {
    const href = `/servidores/${s.id}`
    const level = visibleStatus(s)
    const snap = s.snapshot as Snapshot | null
    if (level === 'red') {
      const why = s.error ? [s.error] : redReasons(snap)
      out.push({ key: `server-red-${s.id}`, kind: 'server', level: 'critical', title: s.name, detail: why.length ? `En rojo: ${why.join('; ')}` : 'En rojo', href, at: s.lastAttemptAt })
    }
    else if (level === 'grey') out.push({ key: `server-grey-${s.id}`, kind: 'server', level: 'critical', title: s.name, detail: s.error ? `Sin datos: ${s.error}` : 'Sin datos recientes', href, at: s.lastOkAt })
    if (s.checks.length) out.push({ key: `server-checks-${s.id}`, kind: 'server', level: 'warning', title: s.name, detail: `Protección incompleta: ${s.checks.map((c) => c.detail).join(', ')}`, href, at: s.lastOkAt, fixes: s.checks.flatMap((c) => (c.detail ? [{ detail: c.detail, fix: c.fix }] : [])) })
    const m = snap?.cards?.maintenance
    if (m?.security) out.push({ key: `patches-${s.id}`, kind: 'patches', level: 'warning', title: s.name, detail: `${m.security} ${m.security === 1 ? 'parche' : 'parches'} de seguridad ${m.security === 1 ? 'pendiente' : 'pendientes'}: apt upgrade`, href, at: s.lastOkAt })
    if (m?.reboot) out.push({ key: `reboot-${s.id}`, kind: 'server', level: 'warning', title: s.name, detail: 'Reinicio pendiente tras actualizar', href, at: s.lastOkAt })
  }
  return out
}

async function dependencyAlerts(): Promise<Alert[]> {
  const [projects, scopes] = await Promise.all([
    prisma.project.findMany({
      where: AUDIT_WHERE,
      select: { id: true, name: true, audits: true, advisories: { where: ALERT_WHERE, select: { scope: true, package: true, severity: true, firstSeenAt: true } } },
    }),
    auditScopes(),
  ])
  const out: Alert[] = []
  for (const p of projects) {
    for (const scope of scopes.get(p.id) ?? []) {
      const base = { kind: 'deps' as const, title: `${p.name} · ${SCOPE_LABEL[scope].toLowerCase()}`, href: `/proyectos/${p.id}` }
      const found = p.advisories.filter((a) => a.scope === scope)
      const audit = p.audits.find((a) => a.scope === scope)
      if (found.length) {
        const pkgs = [...new Set(found.map((a) => a.package))]
        out.push({
          ...base, key: `deps-${scope}-${p.id}`, level: found.some((a) => a.severity === 'critical') ? 'critical' : 'warning',
          detail: `${found.length} ${found.length === 1 ? 'vulnerabilidad' : 'vulnerabilidades'} por actualizar: ${pkgs.slice(0, 4).join(', ')}${pkgs.length > 4 ? ` y ${pkgs.length - 4} más` : ''}`,
          at: found.reduce<Date | null>((min, a) => (!min || a.firstSeenAt < min ? a.firstSeenAt : min), null),
        })
      }
      if (audit?.error) out.push({ ...base, key: `audit-error-${scope}-${p.id}`, level: 'warning', detail: `La auditoría ha fallado: ${audit.error}`, at: audit.attemptedAt })
      else if (auditStale(audit)) out.push({ ...base, key: `audit-stale-${scope}-${p.id}`, level: 'warning', detail: audit?.auditedAt ? 'Sin auditar las dependencias en 3 días' : 'Dependencias sin auditar todavía', at: audit?.auditedAt ?? null })
    }
  }
  return out
}

async function backupAlerts(): Promise<Alert[]> {
  const [conns, backups, files] = await Promise.all([
    prisma.integrationConnection.findMany({ where: { provider: { in: [...BACKUP_PROVIDERS, STORE_PROVIDER] } }, select: { id: true, label: true, lastOkAt: true, lastError: true, createdAt: true } }),
    prisma.backup.findMany({ include: { connection: { select: { lastOkAt: true } } } }),
    prisma.sqliteFile.findMany({ where: { coveredBy: null, ignoredAt: null }, select: { path: true, firstSeenAt: true, server: { select: { id: true, name: true } } }, orderBy: { path: 'asc' } }),
  ])
  const out: Alert[] = []
  for (const c of conns) {
    if (Date.now() - (c.lastOkAt ?? c.createdAt).getTime() > UNREAD_MS) out.push({ key: `backup-source-${c.id}`, kind: 'backup', level: 'warning', title: c.label, detail: `Central no puede leer sus copias${c.lastError ? `: ${c.lastError}` : ''}`, href: '/respaldos', at: c.lastOkAt })
  }
  for (const b of backups) {
    const a = backupState(b, b.connection.lastOkAt).alert
    const t = testAlert(b)
    if (t) out.push({ key: `restore-${b.id}`, kind: 'backup', level: t.level, title: [b.group, b.name, b.destination].filter(Boolean).join(' · '), detail: t.detail, href: b.projectId ? `/proyectos/${b.projectId}` : '/respaldos', at: b.testedAt })
    if (a) out.push({ key: `backup-${b.id}`, kind: 'backup', level: a.level, title: [b.group, b.name, b.destination].filter(Boolean).join(' · '), detail: a.detail, href: b.projectId ? `/proyectos/${b.projectId}` : '/respaldos', at: b.status === 'error' ? b.lastAt : b.lastOkAt ?? b.firstSeenAt })
  }
  // una por servidor: una por fichero taparía el resto
  for (const server of new Map(files.map((f) => [f.server.id, f.server])).values()) {
    const own = files.filter((f) => f.server.id === server.id)
    const names = own.slice(0, 3).map((f) => f.path.split('/').slice(-2).join('/'))
    out.push({ key: `sqlite-${server.id}`, kind: 'backup', level: 'warning', title: server.name, detail: `${own.length} ${own.length === 1 ? 'base de datos SQLite' : 'bases de datos SQLite'} sin copia: ${names.join(', ')}${own.length > 3 ? ` y ${own.length - 3} más` : ''}`, href: '/respaldos', at: own.reduce((min, f) => (f.firstSeenAt < min ? f.firstSeenAt : min), own[0].firstSeenAt) })
  }
  return out
}

/** Todas las alertas abiertas: primero las críticas, después por tipo y nombre. */
export async function collectAlerts(): Promise<Alert[]> {
  const all = (await Promise.all([webAlerts(), serverAlertsList(), dependencyAlerts(), backupAlerts()])).flat()
  const kinds = Object.keys(ALERT_KIND_LABEL)
  return all.sort((a, b) => (a.level === b.level ? 0 : a.level === 'critical' ? -1 : 1) || kinds.indexOf(a.kind) - kinds.indexOf(b.kind) || a.title.localeCompare(b.title, 'es'))
}
