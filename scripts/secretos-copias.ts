/**
 * Copia del entorno desplegado (pruebas y producción) de los proyectos con contenedores enlazados, leído con la clave
 * de administración de Central. Solo guarda una versión nueva si algo ha cambiado. Nunca muestra valores.
 * Con Central en el servidor lo hace a diario el servicio «tareas».
 *
 *   bun run secretos:copias
 */
import { prisma } from '../src/lib/prisma'
import { pullAllServerEnvs } from '../src/lib/secrets-store'

await pullAllServerEnvs(console.log)
await prisma.$disconnect()
