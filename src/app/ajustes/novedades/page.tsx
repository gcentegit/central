import fs from 'node:fs'
import path from 'node:path'
import { requireSession } from '@/lib/session'
import { ArrowLeft } from 'lucide-react'
import { Card, PageTitle, ButtonLink } from '@/components/ui'

export const dynamic = 'force-dynamic'

type Block = { version: string; date: string; items: string[] }

const MONTHS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12']

/** Parsea CHANGELOG.md: una sección por versión (## x.y.z — fecha) con sus viñetas «- **Tema**: texto». */
function parseChangelog(md: string): Block[] {
  const blocks: Block[] = []
  let cur: Block | null = null
  for (const raw of md.split('\n')) {
    const h = raw.match(/^##\s+v?(\d[\w.]*)\s*(?:—\s*(.*))?$/)
    if (h) {
      const date = (h[2] ?? '').trim().replace(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/, (_, d, m, y) => `${d}/${MONTHS.includes(m) ? m : m}/${y}`)
      cur = { version: h[1], date, items: [] }
      blocks.push(cur)
      continue
    }
    const item = raw.match(/^-\s+(.*)$/)
    if (item && cur) cur.items.push(item[1])
    else if (!raw.startsWith('#') && raw.trim() && cur && cur.items.length) cur.items[cur.items.length - 1] += ` ${raw.trim()}`
  }
  return blocks
}

const VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? '?'

/** Viñeta con «**Tema**: resto» en negrita como el CHANGELOG; el resto, texto normal. */
function Item({ text }: { text: string }) {
  const m = text.match(/^\*\*(.+?)\*\*\s*[:—]?\s*(.*)$/s)
  return (
    <li className="leading-relaxed">
      {m ? (<><span className="font-semibold text-ink">{m[1]}</span>{m[2] && <>: {m[2]}</>}</>) : text}
    </li>
  )
}

export default async function NovedadesPage() {
  await requireSession()
  const file = path.join(process.cwd(), 'CHANGELOG.md')
  const blocks = fs.existsSync(file) ? parseChangelog(fs.readFileSync(file, 'utf8')) : []
  return (
    <>
      <PageTitle title="Novedades" sub={`Central v${VERSION} · lo que ha cambiado en cada versión`} action={<ButtonLink href="/ajustes" variant="ghost"><ArrowLeft className="size-5" aria-hidden />Volver a ajustes</ButtonLink>} />
      {blocks.length === 0 ? (
        <Card><p className="text-muted">No se ha encontrado el CHANGELOG.md de esta instalación.</p></Card>
      ) : blocks.map((b) => (
        <Card
          key={b.version}
          title={`v${b.version}${b.version === VERSION ? ' · versión actual' : ''}`}
          note={b.date || undefined}
          className="mb-4">
          <ul className="list-disc space-y-2 pl-5 text-base text-muted marker:text-muted">
            {b.items.map((t, i) => <Item key={i} text={t} />)}
          </ul>
        </Card>
      ))}
    </>
  )
}