import { Building2, ChevronDown, LogOut, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { useLogout, useSession } from '../features/auth/session.js'
import { Avatar } from './ui.jsx'

const itemClass =
  'flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 focus-visible:bg-slate-100 focus-visible:outline-none'

export function ProfileMenu() {
  const { data: session } = useSession()
  const logout = useLogout()
  const [open, setOpen] = useState(false)
  const containerRef = useRef(null)

  // Close on a click outside the menu or on Escape.
  useEffect(() => {
    if (!open) return undefined
    const onPointerDown = (event) => {
      if (!containerRef.current?.contains(event.target)) setOpen(false)
    }
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  if (!session) return null
  const { user } = session
  const close = () => setOpen(false)

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex items-center gap-2 rounded-lg p-1 pr-2 text-sm hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-indigo-600"
      >
        <Avatar name={user.name} />
        <span className="hidden max-w-40 truncate font-medium text-slate-700 sm:block">{user.name}</span>
        <ChevronDown aria-hidden="true" className="size-4 text-slate-400" />
      </button>

      {open && (
        <div role="menu" className="absolute right-0 z-30 mt-2 w-64 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg">
          <div className="px-2.5 py-2">
            <p className="truncate text-sm font-medium text-slate-900">{user.name}</p>
            <p className="truncate text-xs text-slate-500">{user.email}</p>
          </div>
          <div className="my-1 border-t border-slate-100" />
          <Link role="menuitem" to="/app?switch=1" onClick={close} className={itemClass}>
            <Building2 aria-hidden="true" className="size-4 text-slate-400" />
            Your organizations
          </Link>
          <Link role="menuitem" to="/app/new" onClick={close} className={itemClass}>
            <Plus aria-hidden="true" className="size-4 text-slate-400" />
            Create organization
          </Link>
          <div className="my-1 border-t border-slate-100" />
          <button
            role="menuitem"
            type="button"
            disabled={logout.isPending}
            onClick={() => logout.mutate()}
            className={itemClass}
          >
            <LogOut aria-hidden="true" className="size-4 text-slate-400" />
            {logout.isPending ? 'Logging out...' : 'Log out'}
          </button>
        </div>
      )}
    </div>
  )
}
