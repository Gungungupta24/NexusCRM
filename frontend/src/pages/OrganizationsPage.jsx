// /app: decides where a logged-in user lands.
//   no organizations -> organization setup; otherwise the last opened one (or the only one).
//   /app?switch=1 always shows the picker.
import { ChevronRight, Plus } from 'lucide-react'
import { Link, Navigate, useSearchParams } from 'react-router'
import { Badge, Card } from '../components/ui.jsx'
import { useSession } from '../features/auth/session.js'
import { lastOrganizationId } from '../features/organizations/organizations.js'
import { roleLabel } from '../lib/format.js'

export function OrganizationsPage() {
  const { data: session } = useSession() // RequireAuth guarantees a session here
  const [params] = useSearchParams()
  const { memberships } = session

  if (!params.has('switch')) {
    if (memberships.length === 0) return <Navigate to="/app/new" replace />
    const last = memberships.find((m) => m.organization.id === lastOrganizationId())
    if (last) return <Navigate to={`/app/${last.organization.id}`} replace />
    if (memberships.length === 1) return <Navigate to={`/app/${memberships[0].organization.id}`} replace />
  }

  return (
    <div className="mx-auto max-w-2xl">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Your organizations</h1>
          <p className="mt-1 text-sm text-slate-600">Choose a workspace to open.</p>
        </div>
        <Link
          to="/app/new"
          className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          <Plus aria-hidden="true" className="size-4" />
          New organization
        </Link>
      </div>

      {memberships.length === 0 ? (
        <Card className="mt-6 p-6 text-sm text-slate-600">
          You are not a member of any organization yet. Create one, or open the invite link an admin sent you.
        </Card>
      ) : (
        <Card className="mt-6 divide-y divide-slate-100">
          {memberships.map(({ memberId, role, organization }) => (
            <Link
              key={memberId}
              to={`/app/${organization.id}`}
              className="flex items-center gap-4 px-5 py-4 first:rounded-t-xl last:rounded-b-xl hover:bg-slate-50"
            >
              <span aria-hidden="true" className="grid size-10 place-items-center rounded-lg bg-indigo-50 font-semibold text-indigo-700">
                {organization.name[0]?.toUpperCase()}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-slate-900">{organization.name}</span>
                <span className="block truncate text-sm text-slate-500">{organization.slug}</span>
              </span>
              <Badge tone={role === 'ADMIN' ? 'indigo' : 'neutral'}>{roleLabel(role)}</Badge>
              <ChevronRight aria-hidden="true" className="size-4 text-slate-400" />
            </Link>
          ))}
        </Card>
      )}
    </div>
  )
}
