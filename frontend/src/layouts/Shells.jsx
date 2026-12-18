// Page shells used outside an organization.
import { Link, Outlet } from 'react-router'
import { NavigationProgress } from '../components/NavigationProgress.jsx'
import { ProfileMenu } from '../components/ProfileMenu.jsx'
import { Logo } from '../components/ui.jsx'

// Login, register and invite pages: a centred column.
export function AuthShell() {
  return (
    <div className="flex min-h-screen flex-col px-6 py-8">
      <Link to="/" className="self-start rounded-lg focus-visible:outline-2 focus-visible:outline-indigo-600">
        <Logo />
      </Link>
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-10">
        <Outlet />
      </main>
    </div>
  )
}

// Logged in, but not inside an organization yet: organization picker and setup.
export function AccountShell() {
  return (
    <div className="min-h-screen">
      <NavigationProgress />
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-6">
          <Link to="/app?switch=1" className="rounded-lg focus-visible:outline-2 focus-visible:outline-indigo-600">
            <Logo />
          </Link>
          <ProfileMenu />
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-6 py-10">
        <Outlet />
      </main>
    </div>
  )
}
