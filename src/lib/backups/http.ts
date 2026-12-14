/** Petición de lectura a la API de Dokploy o Zerobyte, con errores que se entienden y nunca llevan la clave. */
import { isIP } from 'node:net'
import type { z } from 'zod'
import type { BackupSource } from './types'

export class SourceError extends Error {
  constructor(message: string, readonly status: number | null = null) { super(message) }
}

/** La clave viaja en cada petición: sin https solo se acepta en la red local o en Tailscale. */
export function safeUrl(raw: string) {
  const u = new URL(raw)
  if (u.protocol === 'https:') return true
  if (u.protocol !== 'http:') return false
  const h = u.hostname
  if (isIP(h) === 4) return /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(h)
  return !h.includes('.') || h.endsWith('.local') || h.endsWith('.ts.net')
}

export async function getJson<T>(name: string, src: BackupSource, path: string, schema: z.ZodType<T>, timeoutMs = 20_000, body?: object): Promise<T> {
  const headers: Record<string, string> = { 'x-api-key': src.apiKey, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) }
  if (src.cfId && src.cfSecret) {
    headers['CF-Access-Client-Id'] = src.cfId
    headers['CF-Access-Client-Secret'] = src.cfSecret
  }
  let res: Response
  try {
    // sin seguir redirecciones: la clave no puede acabar en otro servidor
    res = await fetch(`${src.url}${path}`, { headers, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}), redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) })
  } catch (e) {
    throw new SourceError((e as Error).name === 'TimeoutError' ? `${name} tarda demasiado en responder` : `No se pudo conectar con ${name}`)
  }
  if (res.status >= 300 && res.status < 400) {
    throw new SourceError(/cloudflareaccess\.com/.test(res.headers.get('location') ?? '')
      ? `${name} está detrás de Cloudflare Access: añade un token de servicio en Ajustes`
      : `La dirección de ${name} lleva a otra: escribe la definitiva en Ajustes`, res.status)
  }
  if (res.status === 401) throw new SourceError(`${name} no acepta la clave de API`, 401)
  if (res.status === 403) throw new SourceError(`${name} no da permiso para leer las copias con esa clave`, 403)
  if (res.status === 429) throw new SourceError(`${name} ha frenado a Central por demasiadas peticiones`, 429)
  if (!res.ok) throw new SourceError(`${name} respondió con el error ${res.status}`, res.status)
  const data: unknown = await res.json().catch(() => { throw new SourceError(`${name} no ha respondido con datos: revisa la dirección`) })
  const parsed = schema.safeParse(data)
  if (!parsed.success) throw new SourceError(`Central no entiende la respuesta de ${name} (¿versión nueva?)`)
  return parsed.data
}
