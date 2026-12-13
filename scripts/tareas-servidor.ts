/**
 * Tareas programadas de Central en producción (servicio «tareas» del compose): lo que en el Mac hacía launchd.
 * Cada minuto lee los servidores a los que les toca; cada 10 minutos comprueba las webs y sincroniza Uptime Kuma;
 * al arrancar y cada día copia las variables desplegadas de los contenedores enlazados (solo guarda lo que cambia).
 */
import { runServers } from '../src/lib/servers/collect'
import { runUptime } from '../src/lib/uptime'
import { syncKuma } from '../src/lib/kuma'
import { pullAllServerEnvs } from '../src/lib/secrets-store'

const MIN = 60_000
const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a)
const busy = { servers: false, uptime: false, envs: false }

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

log('tareas de Central en marcha')
// la primera lectura repone las huellas de los servidores, que también necesita la copia de variables
void servers().then(envs)
void uptime()
setInterval(servers, MIN)
setInterval(uptime, 10 * MIN)
setInterval(envs, 24 * 60 * MIN)
