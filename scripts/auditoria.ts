// Auditoría de dependencias (osv-scanner) de las carpetas de desarrollo y de lo que está en producción, y envío del estado a Uptime Kuma.
import 'dotenv/config'
const { runAudit } = await import('../src/lib/audit-import')
const { prisma } = await import('../src/lib/prisma')
const n = await runAudit((m) => console.log(m))
console.log(`${n} carpetas de desarrollo auditadas`)
const m = await (await import('../src/lib/audit-production')).auditProduction({ log: (x) => console.log(x) })
console.log(`${m} proyectos en producción auditados`)
try {
  const s = await (await import('../src/lib/kuma-push')).pushSecurity()
  if (s) console.log(`Uptime Kuma: estado enviado a ${s.sent} monitores${s.failed ? `, ${s.failed} fallidos` : ''}`)
} catch (e) {
  console.log(`Uptime Kuma: ${e instanceof Error ? e.message : 'error'}`)
}
await prisma.$disconnect()
