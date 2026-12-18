// The dashboard shell for /app/:organizationId: sidebar navigation, top bar with the
// organization name, plan badge and profile menu. It loads the organization (which also
// proves membership: the API answers 404 for non-members) and passes it to the pages.
import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeftRight, Contact, CreditCard, KanbanSquare, LayoutDashboard, ListTodo, Menu, Target, Users, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useParams } from 'react-router'
import { ProfileMenu } from '../components/ProfileMenu.jsx'
import { NavigationProgress } from '../components/NavigationProgress.jsx'
import { Alert, Badge, FullPageSpinner, Logo } from '../components/ui.jsx'
import { useSession } from '../features/auth/session.js'
import { NotificationPanel } from '../features/notifications/NotificationPanel.jsx'
import { rememberOrganization, useOrganization } from '../features/organizations/organizations.js'
import { hasProAccess, roleLabel } from '../lib/format.js'
import { sessionQueryKey } from '../lib/queryClient.js'

// Role-specific navigation: each item lists the roles that see it. Hiding a link is only
// a convenience; the API enforces the same rule (requireRole) on every request.
const NAV_ITEMS = [
  { path: '', label: 'Dashboard', icon: LayoutDashboard, roles: ['ADMIN', 'EMPLOYEE'] },
  { path: 'leads', label: 'Leads', icon: Target, roles: ['ADMIN', 'EMPLOYEE'] },
  { path: 'customers', label: 'Customers', icon: Contact, roles: ['ADMIN', 'EMPLOYEE'] },
  { path: 'deals', label: 'Pipeline', icon: KanbanSquare, roles: ['ADMIN', 'EMPLOYEE'] },
  { path: 'tasks', label: 'Tasks', icon: ListTodo, roles: ['ADMIN', 'EMPLOYEE'] },
  { path: 'employees', label: 'Employees', icon: Users, roles: ['ADMIN'] },
  { path: 'billing', label: 'Billing', icon: CreditCard, roles: ['ADMIN'] },
]

export function PlanBadge({ subscription }) {
  return hasProAccess(subscription) ? <Badge tone="indigo">Pro</Badge> : <Badge>Free</Badge>
}

function Sidebar({ organizationId, organization, membership, onNavigate, showSwitch }) {
  const items = NAV_ITEMS.filter((item) => item.roles.includes(membership.role))

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-16 items-center px-5">
        <Logo />
      </div>

      <div className="mx-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <p className="truncate text-sm font-semibold text-slate-900" title={organization.name}>
            {organization.name}
          </p>
          <PlanBadge subscription={organization.subscription} />
        </div>
        <p className="mt-0.5 text-xs text-slate-500">{roleLabel(membership.role)}</p>
        {showSwitch && (
          <Link
            to="/app?switch=1"
            onClick={onNavigate}
            className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-indigo-600 hover:text-indigo-700"
          >
            <ArrowLeftRight aria-hidden="true" className="size-3.5" />
            Switch organization
          </Link>
        )}
      </div>

      <nav aria-label="Main" className="mt-4 flex-1 space-y-1 px-3">
        {items.map(({ path, label, icon: Icon }) => (
          <NavLink
            key={label}
            to={`/app/${organizationId}${path ? `/${path}` : ''}`}
            end={path === ''}
            onClick={onNavigate}
            className={({ isActive }) =>
              `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                isActive ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`
            }
          >
            <Icon aria-hidden="true" className="size-4.5" />
            {label}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}

function OrganizationError({ error }) {
  const inactive = error.code === 'MEMBERSHIP_INACTIVE'
  const notFound = error.status === 404
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-6">
      <Alert
        title={inactive ? 'Your access was deactivated' : notFound ? 'Organization not found' : "We couldn't load this organization"}
      >
        {inactive
          ? 'An admin of this organization has deactivated your membership. Contact them if you think this is a mistake.'
          : notFound
            ? "It doesn't exist, or you are not a member of it."
            : error.message}
      </Alert>
      <Link to="/app?switch=1" className="text-sm font-medium text-indigo-600 hover:text-indigo-700">
        Go to your organizations
      </Link>
    </div>
  )
}

export function OrganizationLayout() {
  const { organizationId } = useParams()
  const { data, isPending, isError, error } = useOrganization(organizationId)
  const { data: session } = useSession()
  const queryClient = useQueryClient()
  const [menuOpen, setMenuOpen] = useState(false)

  useEffect(() => {
    if (data) rememberOrganization(organizationId)
  }, [data, organizationId])

  // Lost access (removed, deactivated): the session's organization list is stale too.
  useEffect(() => {
    if (error?.status === 403 || error?.status === 404) {
      queryClient.invalidateQueries({ queryKey: sessionQueryKey })
    }
  }, [error, queryClient])

  if (isPending) return <FullPageSpinner />
  if (isError) return <OrganizationError error={error} />

  const { organization, membership } = data
  const closeMenu = () => setMenuOpen(false)
  const sidebarProps = {
    organizationId,
    organization,
    membership,
    showSwitch: (session?.memberships.length ?? 0) > 1,
  }

  return (
    <div className="min-h-screen lg:pl-64">
      <NavigationProgress />
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 hidden w-64 border-r border-slate-200 bg-white lg:block">
        <Sidebar {...sidebarProps} />
      </aside>

      {/* Mobile drawer */}
      {menuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <button type="button" aria-label="Close navigation" className="absolute inset-0 bg-slate-900/40" onClick={closeMenu} />
          <aside className="absolute inset-y-0 left-0 w-72 max-w-[85%] bg-white shadow-xl">
            <button
              type="button"
              aria-label="Close navigation"
              onClick={closeMenu}
              className="absolute top-4 right-3 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
            >
              <X aria-hidden="true" className="size-5" />
            </button>
            <Sidebar {...sidebarProps} onNavigate={closeMenu} />
          </aside>
        </div>
      )}

      <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur sm:px-6">
        <button
          type="button"
          aria-label="Open navigation"
          onClick={() => setMenuOpen(true)}
          className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
        >
          <Menu aria-hidden="true" className="size-5" />
        </button>
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-semibold text-slate-900">{organization.name}</span>
          <PlanBadge subscription={organization.subscription} />
        </div>
        <div className="ml-auto flex items-center gap-2">
          {/* key: another organization starts with a closed panel */}
          <NotificationPanel key={organization.id} organizationId={organization.id} />
          <ProfileMenu />
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <Outlet context={{ organization, membership }} />
      </main>
    </div>
  )
}
