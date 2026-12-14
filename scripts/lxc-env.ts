/**
 * Genera el .env de Central en el LXC con secretos aleatorios nuevos. No sobrescribe un fichero que ya exista
 * y nunca muestra los valores: solo la ruta del fichero y la contraseña de entrada, una vez.
 *
 *   bun scripts/lxc-env.ts [ruta]          (por defecto .env)
 */
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const file = path.resolve(process.argv[2] ?? '.env')
if (fs.existsSync(file)) {
  console.error(`${file} ya existe: no se sobrescribe. Bórralo o elige otra ruta.`)
  process.exit(1)
}

const token = (bytes = 32) => randomBytes(bytes).toString('base64url')
const password = token(18)
const vars = {
  POSTGRES_PASSWORD: token(),
  CENTRAL_PASSWORD: password,
  CENTRAL_SESSION_SECRET: token(48),
  // 32 bytes en base64: cifra los secretos de la BD. Guarda una copia fuera del LXC: sin ella no se pueden leer.
  CENTRAL_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  // cifra las copias de la base de datos. Guárdala también fuera del LXC: sin ella las copias no sirven.
  CENTRAL_BACKUP_KEY: randomBytes(32).toString('base64'),
  CRON_TOKEN: token(),
  CENTRAL_API_TOKEN: token(),
  CENTRAL_WORKER_TOKEN: token(),
  // cuentas u organizaciones de git propias, separadas por comas (p. ej. «tu-usuario,tu-organizacion»)
  CENTRAL_OWNERS: '',
}

const body = Object.entries(vars).map(([k, v]) => `${k}=${v}`).join('\n') + '\n'
fs.writeFileSync(file, body, { mode: 0o600 })
console.log(`Creado ${file} (permisos 600).`)
console.log(`Contraseña para entrar en Central: ${password}`)
console.log('Rellena CENTRAL_OWNERS y guarda una copia de CENTRAL_ENCRYPTION_KEY y CENTRAL_BACKUP_KEY fuera del LXC.')
