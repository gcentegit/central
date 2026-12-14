/**
 * Restaura una copia de Central (MinIO o R2) en una base de datos vacía. Guía en docs/DESPLIEGUE-LXC.md.
 *
 *   bun scripts/restaurar-central.ts <copia.dump.enc>              descifra y restaura en DATABASE_URL
 *   bun scripts/restaurar-central.ts <copia.dump.enc> --solo-descifrar <salida.dump>
 *
 * Necesita la CENTRAL_BACKUP_KEY con la que se hizo. Si la base de datos ya tiene tablas, no toca nada.
 */
import path from 'node:path'
import pg from 'pg'
import { decryptFile } from '../src/lib/backups/archive'
import { countRows, restoreCentral, withTemp } from '../src/lib/backups/postgres'

const [file, flag, output] = process.argv.slice(2)
const fail = (m: string): never => { console.error(m); process.exit(1) }
if (!file || (flag && (flag !== '--solo-descifrar' || !output))) fail('Uso: bun scripts/restaurar-central.ts <copia.dump.enc> [--solo-descifrar <salida.dump>]')

async function rows() {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL })
  await c.connect()
  try { return await countRows(c) } finally { await c.end() }
}

try {
  if (flag) {
    await decryptFile(file, output)
    console.log(`Descifrada en ${output}. Lleva tus datos sin cifrar: bórrala al terminar.`)
  } else {
    if (Object.keys(await rows()).length) fail('La base de datos ya tiene tablas: no se toca. Sigue la guía para dejarla vacía sin perder lo que hay.')
    await withTemp(async (dir) => {
      const dump = path.join(dir, 'copia.dump')
      await decryptFile(file, dump)
      await restoreCentral(dump)
    })
    const n = Object.values(await rows())
    console.log(`Restaurada: ${n.length} tablas y ${n.reduce((a, b) => a + b, 0)} filas. Ya puedes arrancar Central.`)
  }
} catch (e) { fail((e as Error).message) }
