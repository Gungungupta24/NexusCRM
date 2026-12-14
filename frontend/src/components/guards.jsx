// Route guards. They only decide what to SHOW: the backend enforces access on every
// request, so a user who bypasses a guard in the browser still gets 401/403/404 from the API.
import { Navigate, Outlet, useLocation, useSearchParams } from 'react-router'
import { useSession } from '../features/auth/session.js'
import { useCurrentOrganization } from '../features/organizations/organizations.js'
import { safeNextPath } from '../lib/format.js'
import { Alert, Button, Card, FullPageSpinner } from './ui.jsx'

// Pages that need a logged-in user. Logged-out visitors go to /login?next=<this page>.
export function RequireAuth() {
  const { data: session, isPending, isError, error, refetch } = useSession()
  const location = useLocation()

  if (isPending) return <FullPageSpinner />
  if (isError) {
    return (
      <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-6">
        <Alert title="We couldn't load your account">{error.message}</Alert>
        <Button variant="secondary" className="self-start" onClick={() => refetch()}>
          Try again
        </Button>
      </div>
    )
  }
  if (!session) {
    const next = encodeURIComponent(location.pathname + location.search)
    return <Navigate to={`/login?next=${next}`} replace />
  }
  return <Outlet />
}

// Login/register: a logged-in user is sent on to ?next= (if safe) or to /app.
export function PublicOnly() {
  const { data: session, isPending } = useSession()
  const [params] = useSearchParams()

  if (isPending) return <FullPageSpinner />
  if (session) return <Navigate to={safeNextPath(params.get('next'))} replace />
  return <Outlet />
}

// Inside an organization: only members with one of `roles` see the page.
export function RequireRole({ roles }) {
  const context = useCurrentOrganization()
  if (!roles.includes(context.membership.role)) {
    return (
      <Card className="p-6">
        <h1 className="text-lg font-semibold">No access</h1>
        <p className="mt-1 text-sm text-slate-600">This page is only available to organization admins.</p>
      </Card>
    )
  }
  // A nested <Outlet> starts with an empty context: pass the organization on explicitly.
  return <Outlet context={context} />
}
