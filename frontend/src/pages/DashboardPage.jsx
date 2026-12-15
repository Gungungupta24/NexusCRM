// Organization home. CRM figures (customers, leads, deals, tasks) are added with their modules.
import { ArrowRight, CreditCard, ShieldCheck, Users } from 'lucide-react'
import { Link } from 'react-router'
import { Card } from '../components/ui.jsx'
import { useSession } from '../features/auth/session.js'
import { useCurrentOrganization } from '../features/organizations/organizations.js'
import { formatDate, hasProAccess, roleLabel } from '../lib/format.js'

function StatCard({ icon: Icon, label, value, detail }) {
  return (
    <Card className="p-5">
      <div className="flex items-center gap-2 text-sm text-slate-500">
        <Icon aria-hidden="true" className="size-4" />
        {label}
      </div>
      <p className="mt-2 text-2xl font-semibold tracking-tight text-slate-900">{value}</p>
      {detail && <p className="mt-1 text-sm text-slate-500">{detail}</p>}
    </Card>
  )
}

export function DashboardPage() {
  const { organization, membership } = useCurrentOrganization()
  const { data: session } = useSession()
  const firstName = session?.user.name.split(' ')[0]
  const isAdmin = membership.role === 'ADMIN'
  const pro = hasProAccess(organization.subscription)

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Welcome back, {firstName}</h1>
      <p className="mt-1 text-sm text-slate-600">
        {organization.description || `Here is an overview of ${organization.name}.`}
      </p>

      <div className="mt-8 grid gap-4 sm:grid-cols-3">
        <StatCard
          icon={Users}
          label="Active members"
          value={organization.activeMemberCount}
          detail={organization.activeMemberCount === 1 ? 'Just you so far' : 'Including you'}
        />
        <StatCard icon={ShieldCheck} label="Your role" value={roleLabel(membership.role)} />
        <StatCard
          icon={CreditCard}
          label="Plan"
          value={pro ? 'Pro' : 'Free'}
          detail={pro ? `Active until ${formatDate(organization.subscription.expiresAt)}` : 'Core CRM features'}
        />
      </div>

      {isAdmin ? (
        <Card className="mt-6 flex flex-wrap items-center justify-between gap-4 p-5">
          <div>
            <h2 className="font-semibold text-slate-900">Bring your team in</h2>
            <p className="mt-1 text-sm text-slate-600">
              Create an invite link for each colleague. Links work once and expire after 48 hours.
            </p>
          </div>
          <Link
            to={`/app/${organization.id}/employees`}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-700"
          >
            Manage employees
            <ArrowRight aria-hidden="true" className="size-4" />
          </Link>
        </Card>
      ) : (
        <Card className="mt-6 p-5">
          <h2 className="font-semibold text-slate-900">You’re all set</h2>
          <p className="mt-1 text-sm text-slate-600">
            Open{' '}
            <Link to={`/app/${organization.id}/leads`} className="font-medium text-indigo-600 hover:text-indigo-700">
              Leads
            </Link>{' '}
            to see what is assigned to you. Your organization’s admins manage team access.
          </p>
        </Card>
      )}
    </>
  )
}
