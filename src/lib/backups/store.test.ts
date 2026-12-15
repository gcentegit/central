import { expect, test } from 'bun:test'
import { openStore } from './store'

async function failure(code: string, message: string) {
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: () => new Response(`<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${message}</Message></Error>`, { status: 400, headers: { 'content-type': 'application/xml' } }),
  })
  try {
    await openStore({ endpoint: server.url.origin, region: 'us-east-1', bucket: 'copias', accessKeyId: 'a', secretAccessKey: 'b' }).check('central/')
    return ''
  } catch (e) { return (e as Error).message } finally { await server.stop(true) }
}

test('el puerto de la consola de MinIO se explica', async () => {
  expect(await failure('InvalidArgument', 'S3 API Requests must be made to API port.')).toContain('puerto de la API S3')
})

test('un error desconocido enseña lo que dice el almacén', async () => {
  expect(await failure('InvalidArgument', 'Otra cosa')).toBe('El almacén ha fallado: error InvalidArgument (Otra cosa)')
})
