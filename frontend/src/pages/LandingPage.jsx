import { ArrowRight, Building2, KanbanSquare, ShieldCheck, UserPlus } from 'lucide-react'
import { Link } from 'react-router'
import { Logo } from '../components/ui.jsx'
import { useSession } from '../features/auth/session.js'

const FEATURES = [
  {
    icon: Building2,
    title: 'One workspace per company',
    text: 'Every organization’s customers, leads and deals are isolated from every other organization, down to the database.',
  },
  {
    icon: ShieldCheck,
    title: 'Admin and employee roles',
    text: 'Admins manage the team and settings. Employees see the work assigned to them.',
  },
  {
    icon: UserPlus,
    title: 'Invite links for your team',
    text: 'Share a single-use link that expires in 48 hours. Deactivate access with one click.',
  },
  {
    icon: KanbanSquare,
    title: 'From lead to closed deal',
    text: 'Track customers, follow up on leads and move deals through your sales pipeline.',
  },
]

const CURRENT_YEAR = new Date().getFullYear()

const primaryLink =
  'inline-flex h-11 items-center gap-2 rounded-lg bg-indigo-600 px-5 text-sm font-medium text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600'

export function LandingPage() {
  const { data: session } = useSession()

  return (
    <div className="min-h-screen bg-white">
      <header className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
        <Logo />
        <nav className="flex items-center gap-2">
          {session ? (
            <Link to="/app" className={primaryLink}>
              Open app
            </Link>
          ) : (
            <>
              <Link to="/login" className="rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100">
                Log in
              </Link>
              <Link to="/register" className={primaryLink}>
                Get started
              </Link>
            </>
          )}
        </nav>
      </header>

      <main>
        <section className="mx-auto max-w-6xl px-6 pt-20 pb-16 sm:pt-28">
          <p className="text-sm font-semibold text-indigo-600">CRM for small sales teams</p>
          <h1 className="mt-3 max-w-3xl text-4xl font-semibold tracking-tight text-slate-900 sm:text-5xl">
            Keep your customers, leads and deals in one shared workspace.
          </h1>
          <p className="mt-5 max-w-2xl text-lg text-slate-600">
            Create an organization, invite your team and decide who can do what. Everyone works from the same up-to-date
            pipeline.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link to={session ? '/app' : '/register'} className={primaryLink}>
              {session ? 'Go to your workspace' : 'Create your workspace'}
              <ArrowRight aria-hidden="true" className="size-4" />
            </Link>
            {!session && (
              <Link to="/login" className="px-3 py-2 text-sm font-medium text-slate-700 hover:text-slate-900">
                I already have an account
              </Link>
            )}
          </div>
        </section>

        <section aria-label="Features" className="border-t border-slate-100 bg-slate-50">
          <div className="mx-auto grid max-w-6xl gap-x-10 gap-y-10 px-6 py-16 sm:grid-cols-2">
            {FEATURES.map(({ icon: Icon, title, text }) => (
              <div key={title} className="flex gap-4">
                <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-white text-indigo-600 ring-1 ring-slate-200">
                  <Icon aria-hidden="true" className="size-5" />
                </span>
                <div>
                  <h2 className="font-semibold text-slate-900">{title}</h2>
                  <p className="mt-1 text-sm text-slate-600">{text}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="mx-auto max-w-6xl px-6 py-8 text-sm text-slate-500">© {CURRENT_YEAR} NexusCRM</footer>
    </div>
  )
}
