'use client'

import * as D from '@radix-ui/react-dialog'
import { DatabaseBackup, FileText, FolderGit2, Globe, LayoutDashboard, ListTodo, Menu as MenuIcon, Server, Settings, Shapes, Users, X } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useState } from 'react'
import { AlertsBell, type BellAlert } from './alerts-bell'
import { Logo } from './logo'
import { buttonClass } from './ui/button'
import { cn } from './ui/cn'

const NAV = [
  { href: '/', label: 'Resumen', Icon: LayoutDashboard },
  { href: '/pendientes', label: 'Pendientes', Icon: ListTodo },
  { href: '/proyectos', label: 'Proyectos', Icon: FolderGit2 },
  { href: '/webs', label: 'Webs', Icon: Globe },
  { href: '/servidores', label: 'Servidores', Icon: Server },
  { href: '/respaldos', label: 'Respaldos', Icon: DatabaseBackup },
  { href: '/clientes', label: 'Clientes', Icon: Users },
  { href: '/presupuestos', label: 'Presupuestos', Icon: FileText },
  { href: '/ajustes', label: 'Ajustes', Icon: Settings },
  { href: '/componentes', label: 'Componentes', Icon: Shapes },
] as const

type Pending = { total: number; fresh: number } | null

function Brand() {
  return (
    <Link href="/" className="flex items-center gap-3 text-xl font-semibold tracking-tight">
      <Logo />
      <span className="flex flex-col leading-tight">
        Central
        <span className="num text-sm font-normal text-muted" title="Versión de Central (CHANGELOG.md)">v{process.env.NEXT_PUBLIC_APP_VERSION}</span>
      </span>
    </Link>
  )
}

function NavLinks({ pending, onNavigate }: { pending: Pending; onNavigate?: () => void }) {
  const path = usePathname()
  const active = (href: string) => (href === '/' ? path === '/' : path.startsWith(href))
  return NAV.map(({ href, label, Icon }) => (
    <Link
      key={href}
      href={href}
      onClick={onNavigate}
      aria-current={active(href) ? 'page' : undefined}
      className={cn(
        'flex items-center gap-3 whitespace-nowrap rounded-lg px-3 py-2 text-base font-medium transition-colors pointer-coarse:py-2.5',
        active(href) ? 'bg-accent-soft text-accent-strong' : 'text-muted hover:bg-ground hover:text-ink',
      )}
    >
      <Icon className="size-5 shrink-0" aria-hidden />
      <span className="flex-1">{label}</span>
      {href === '/pendientes' && pending && pending.total > 0 && (
        <span className="num rounded-full bg-warn px-2 py-0.5 text-sm font-semibold text-white" title={`${pending.fresh} nuevos sin revisar`}>{pending.total}</span>
      )}
    </Link>
  ))
}

/** Navegación: barra lateral fija en escritorio; por debajo de `lg`, barra superior con un botón que abre el menú. */
export function Sidebar({ pending, alerts }: { pending: Pending; alerts: { total: number; critical: number; alerts: BellAlert[] } | null }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <header className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-line bg-panel px-4 py-2 sm:px-6 lg:hidden">
        <Brand />
        <div className="flex items-center gap-2">
          {alerts && <AlertsBell {...alerts} />}
          <D.Root open={open} onOpenChange={setOpen}>
            <D.Trigger className={buttonClass('ghost', 'icon')} aria-label="Abrir el menú"><MenuIcon className="size-6" aria-hidden /></D.Trigger>
            <D.Portal>
              <D.Overlay className="fixed inset-0 z-50 bg-[#050b16]/55 lg:hidden" />
              <D.Content aria-describedby={undefined} className="fixed inset-y-0 right-0 z-50 flex w-72 max-w-[85vw] flex-col gap-1 overflow-y-auto border-l border-line bg-panel p-4 text-ink shadow-2xl focus:outline-none lg:hidden">
                <div className="mb-2 flex items-center justify-between">
                  <D.Title className="px-3 text-lg font-semibold">Menú</D.Title>
                  <D.Close className={buttonClass('ghost', 'icon')} aria-label="Cerrar el menú"><X className="size-6" aria-hidden /></D.Close>
                </div>
                <nav aria-label="Secciones" className="flex flex-col gap-1"><NavLinks pending={pending} onNavigate={() => setOpen(false)} /></nav>
              </D.Content>
            </D.Portal>
          </D.Root>
        </div>
      </header>
      <nav aria-label="Secciones" className="sticky top-0 z-30 hidden h-screen w-60 shrink-0 flex-col gap-1 overflow-y-auto border-r border-line bg-panel px-3 py-6 lg:flex">
        <div className="mb-6 flex items-center justify-between gap-2 px-2">
          <Brand />
          {alerts && <AlertsBell {...alerts} />}
        </div>
        <NavLinks pending={pending} />
      </nav>
    </>
  )
}
