import { cn } from '@/components/ui'
import { compareVersions } from '@/lib/version'
import { ago } from '@/lib/format'
import { Info } from 'lucide-react'

type ServiceSource = {
  version: string | null
  url?: string | null
  versionPath?: string | null
  containerImage?: string | null
}

type Props = {
  local: { version: string | null; branch: string | null }
  code: { version: string | null; branch: string | null }
  staging: ServiceSource
  production: ServiceSource
  versionFile?: string | null
  scannedAt?: Date | null
}

/** Fuente larga para el banner: la API de la app, la label del contenedor, o escrita a mano. */
function sourceText(s: ServiceSource): string {
  if (!s.version) return 'sin versión'
  if (s.url && s.versionPath) return `leída de ${s.url}${s.versionPath} (la app la publica)`
  if (s.containerImage) return `leída de la label de la imagen del contenedor ${s.containerImage}`
  return 'escrita a mano (la app no la publica)'
}

/** Texto corto para el sub del tile: de dónde se lee. */
function sourceShort(s: ServiceSource): string {
  if (!s.version) return 'sin leer'
  if (s.url && s.versionPath) return `leída de ${s.versionPath}`
  if (s.containerImage) return 'del contenedor'
  return 'escrita a mano'
}

/**
 * Las versiones del proyecto una al lado de otra: la carpeta local, la rama de integración (develop o main), pruebas y
 * producción. Lo que va por detrás de la rama de integración se marca, para ver de un vistazo qué falta por actualizar.
 */
export function VersionsStrip({ local, code, staging, production, versionFile, scannedAt }: Props) {
  const behind = (v: string | null) => (v && code.version ? (compareVersions(v, code.version) ?? 0) < 0 : false)
  const ahead = (v: string | null) => (v && code.version ? (compareVersions(v, code.version) ?? 0) > 0 : false)
  const tiles = [
    { label: 'Local', version: local.version, sub: local.branch ? `carpeta en ${local.branch}` : 'carpeta de desarrollo', note: behind(local.version) ? `por detrás de ${code.branch ?? 'la rama de integración'}` : null },
    { label: code.branch ?? 'Código', version: code.version, sub: 'rama de integración', note: null },
    ...(staging.version ? [{ label: 'Pruebas', version: staging.version, sub: sourceShort(staging), note: behind(staging.version) ? 'pendiente de desplegar' : null }] : []),
    { label: 'Producción', version: production.version, sub: production.version ? sourceShort(production) : 'sin leer: publícala en /api/version o pon su ruta en Entornos', note: behind(production.version) ? 'pendiente de desplegar' : ahead(production.version) ? 'más nueva que la rama de integración (¿sin actualizar?)' : null },
  ]
  return (
    <>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {tiles.map((t) => (
        <div key={t.label} className={cn('rounded-2xl border p-4', t.note ? 'border-warn/40 bg-warn-soft' : 'border-line bg-panel')}>
          <div className="text-sm font-medium text-muted">{t.label}</div>
          <div className={cn('num mt-1 text-2xl font-semibold', !t.version && 'text-muted')}>{t.version ? `v${t.version.replace(/^v/, '')}` : '—'}</div>
          <div className="mt-1 text-sm text-muted">{t.sub}</div>
          {t.note && <div className="mt-1 text-sm font-medium text-warn">{t.note}</div>}
        </div>
      ))}
    </div>
    <p className="mt-2 text-sm text-muted">Versiones y ramas leídas del escaneo de carpetas{scannedAt ? <> de <span className="font-medium">hace {ago(scannedAt)}</span> — si algo no cuadra, espera al próximo escaneo o usa «Escanear ahora» en Ajustes</> : ': todavía sin escanear'}.</p>
    <div className="mt-3 rounded-xl border border-line bg-panel p-3 text-sm text-muted">
      <div className="flex items-center gap-1.5 font-medium">
        <Info className="size-4 shrink-0" aria-hidden /> De dónde se lee cada versión
      </div>
      <ol className="mt-2 space-y-1">
        <li><span className="font-medium">1. Rama</span> — Local: {local.branch ?? 'la carpeta'} · Código: {code.branch ?? 'la integración'} (versiones de git/escáner)</li>
        <li><span className="font-medium">2. Fichero</span> — {versionFile ?? <span className="italic">ningún fichero de versión detectado</span>} (package.json, VERSION, pyproject.toml, CHANGELOG…)</li>
        <li><span className="font-medium">3. Pruebas</span> — {staging.version ? sourceShort(staging) : <span className="italic">sin desplegar</span>}</li>
        <li><span className="font-medium">4. Producción</span> — {production.version ? sourceText(production) : <span className="italic">sin versión</span>}</li>
</ol>
    </div>
    </>
  )
}
