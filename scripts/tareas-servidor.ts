/**
 * Tareas programadas de Central en producción (servicio «tareas» del compose): lo que en el Mac hacía launchd.
 * Cada minuto lee los servidores a los que les toca; cada 10 minutos comprueba las webs, sincroniza Uptime Kuma y audita
 * las dependencias de lo que está en producción (cada proyecto, una vez al día);
 * cada hora lee las copias de Dokploy y Zerobyte y,
 * en los servidores a los que les toca, busca SQLite sin copia; al arrancar y cada día copia las variables desplegadas de los contenedores enlazados (solo guarda lo que cambia).
 */
import { auditProduction } from '../src/lib/audit-production'
import { backupCentral } from '../src/lib/backups/central'
import { cleanTemp } from '../src/lib/backups/postgres'
import { testDueBackups } from '../src/lib/backups/restore-test'
import { syncBackups, syncSqlite } from '../src/lib/backups/sync'
import { runServers } from '../src/lib/servers/collect'
import { runUptime } from '../src/lib/uptime'
import { syncKuma } from '../src/lib/kuma'
import { pullAllServerEnvs } from '../src/lib/secrets-store'

const MIN = 60_000
const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a)
const busy = { servers: false, uptime: false, envs: false, audit: false, backups: false, tests: false }

async function servers() {
  if (busy.servers) return
  busy.servers = true
  try {
    const r = await runServers()
    if (r.length) log(`servidores: ${r.map((x) => `${x.name} ${x.ok ? 'OK' : 'ERROR'}`).join(', ')}`)
  } catch (e) { log('servidores:', (e as Error).message) } finally { busy.servers = false }
}

async function uptime() {
  if (busy.uptime) return
  busy.uptime = true
  try {
    const r = await runUptime()
    log(`uptime: ${r.filter((x) => x.up).length}/${r.length} en línea`)
    await syncKuma().catch((e: Error) => log('Uptime Kuma:', e.message))
  } catch (e) { log('uptime:', (e as Error).message) } finally { busy.uptime = false }
}

async function envs() {
  if (busy.envs) return
  busy.envs = true
  try { await pullAllServerEnvs((line) => log('variables:', line)) } catch (e) { log('variables:', (e as Error).message) } finally { busy.envs = false }
}

async function audit() {
  if (busy.audit) return
  busy.audit = true
  try { await auditProduction({ log: (line) => log('dependencias:', line) }) } catch (e) { log('dependencias:', (e as Error).message) } finally { busy.audit = false }
}

async function backups() {
  if (busy.backups) return
  busy.backups = true
  try {
    for (const r of await backupCentral()) log(`copia de Central: ${r.name}: ${r.error ?? 'guardada'}`)
    for (const r of [...await syncBackups(), ...await syncSqlite()]) log(`respaldos: ${r.name}: ${r.error ?? `${r.count} leídos`}`)
  } catch (e) { log('respaldos:', (e as Error).message) } finally { busy.backups = false }
}

// aparte de la lectura: restaurar puede tardar, y la copia de Central no espera por ello
async function tests() {
  if (busy.tests) return
  busy.tests = true
  try {
    for (const r of await testDueBackups()) log(`prueba de restauración: ${r.name}: ${r.status === 'ok' ? 'correcta' : r.error}`)
  } catch (e) { log('prueba de restauración:', (e as Error).message) } finally { busy.tests = false }
}

log('tareas de Central en marcha')
await cleanTemp()
// la primera lectura repone las huellas de los servidores, que también necesita la copia de variables
void servers().then(envs).then(backups).then(tests)
void uptime()
void audit()
setInterval(servers, MIN)
setInterval(uptime, 10 * MIN)
setInterval(audit, 10 * MIN)
setInterval(() => void backups().then(tests), 60 * MIN)
setInterval(envs, 24 * 60 * MIN)
