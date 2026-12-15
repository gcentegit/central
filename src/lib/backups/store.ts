/** Almacén compatible con S3 (MinIO, R2) donde Central guarda su copia, con errores que se entienden. */
import type { S3Client } from 'bun'

export type Store = { endpoint: string; region: string; bucket: string; accessKeyId: string; secretAccessKey: string }
export type StoredFile = { key: string; size: number }

const MIN = 60_000
const REASON: [RegExp, string][] = [
  [/must be made to API port/i, 'esa dirección es la de la consola de MinIO: usa el puerto de la API S3 (normalmente el 9000)'],
  [/access key has length/i, 'la clave de acceso no es del tipo que espera (en R2, usa el «Access Key ID», no el token)'],
  [/NoSuchBucket/i, 'ese bucket no existe'],
  [/InvalidAccessKeyId|Unauthorized/i, 'no reconoce la clave de acceso'],
  [/SignatureDoesNotMatch|InvalidSignature/i, 'la clave secreta no es correcta'],
  [/AccessDenied|Forbidden/i, 'esa clave no tiene permiso para leer, escribir y borrar en el bucket'],
  [/NoSuchKey/i, 'el fichero ya no está'],
  [/ConnectionRefused|FailedToOpenSocket|ENOTFOUND|ECONNREFUSED|ConnectionClosed|DNS/i, 'no se puede conectar con esa dirección'],
]

function client(s: Store): S3Client {
  // Bun trae el cliente S3; con Node (desarrollo en local) no existe
  if (typeof Bun === 'undefined') throw new Error('Las copias de Central solo funcionan con Bun (en la instalación con Docker)')
  return new Bun.S3Client({ endpoint: s.endpoint, region: s.region, bucket: s.bucket, accessKeyId: s.accessKeyId, secretAccessKey: s.secretAccessKey })
}

async function call<T>(ms: number, fn: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([fn(), new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('tarda demasiado en responder')), ms) })])
  } catch (e) {
    const { code = '', name, message } = e as Error & { code?: string }
    const why = REASON.find(([re]) => re.test(`${code} ${message}`))?.[1] ?? (name === 'S3Error' ? `error ${code || 'sin código'}${message ? ` (${message.slice(0, 200)})` : ''}` : message)
    throw new Error(`El almacén ha fallado: ${why}`)
  } finally { clearTimeout(timer) }
}

export function openStore(s: Store) {
  const c = client(s)
  return {
    async list(prefix: string): Promise<StoredFile[]> {
      const out: StoredFile[] = []
      for (;;) {
        const r = await call(MIN / 2, () => c.list({ prefix, maxKeys: 1000, ...(out.length ? { startAfter: out[out.length - 1].key } : {}) }))
        const page = r.contents ?? []
        out.push(...page.map((x) => ({ key: x.key, size: Number(x.size ?? 0) })))
        if (!r.isTruncated || !page.length) return out
      }
    },
    /** Sube el fichero y comprueba que ha llegado entero. */
    async upload(key: string, path: string) {
      const file = Bun.file(path)
      await call(30 * MIN, () => c.write(key, file))
      const { size } = await call(MIN / 2, () => c.stat(key))
      if (size !== file.size) throw new Error('El almacén ha fallado: la copia no ha llegado entera')
    },
    download: (key: string, path: string) => call(30 * MIN, () => Bun.write(path, c.file(key))),
    remove: (key: string) => call(MIN / 2, () => c.delete(key)),
    /** Escribe, lee y borra un fichero de prueba. */
    async check(prefix: string) {
      const key = `${prefix}prueba-de-permisos.txt`
      await call(MIN / 2, () => c.write(key, 'Central'))
      if (!(await this.list(key)).length) throw new Error('El almacén ha fallado: no devuelve lo que se acaba de guardar')
      await this.remove(key)
    },
  }
}
