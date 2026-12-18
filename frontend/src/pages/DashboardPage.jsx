// Organization home. Employees see figures for their own records (decided by the API).
// Pro organizations also get charts (SalesAnalytics, loaded lazily) and, for admins, employee performance.
import { ArrowRight, BarChart3, Contact, CreditCard, KanbanSquare, ListTodo, Target, Trophy, UserCheck, UserX, Users } from 'lucide-react'
import { lazy, Suspense } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { Alert, Badge, Button, Card, Spinner } from '../components/ui.jsx'
import { useEmployeeAnalytics, useSalesAnalytics } from '../features/analytics/analytics.js'
import { EmployeePerformance } from '../features/analytics/EmployeePerformance.jsx'
import { RecentActivity } from '../features/analytics/RecentActivity.jsx'
import { useDashboard } from '../features/dashboard/dashboard.js'
import { useSession } from '../features/auth/session.js'
import { useCurrentOrganization, useUpdateOrganization } from '../features/organizations/organizations.js'
import { formatDate, hasProAccess } from '../lib/format.js'
import { formatMoney } from '../lib/money.js'

// Recharts is large: it is downloaded only when a Pro dashboard shows the charts.
const SalesAnalytics = lazy(() => import('../features/analytics/SalesAnalytics.jsx'))

function SectionLoading({ label }) {
  return (
    <Card className="grid h-40 place-items-center">
      <Spinner label={label} />
    </Card>
  )
}

function LoadError({ title, error, onRetry }) {
  return (
    <Alert title={title}>
      {error.message}{' '}
      <button type="button" onClick={onRetry} className="font-medium underline">
        Try again
      </button>
    </Alert>
  )
}

function UpgradeCard({ organizationId, isAdmin }) {
  return (
    <Card className="flex flex-wrap items-center justify-between gap-4 p-5">
      <div className="flex gap-3">
        <BarChart3 aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-indigo-600" />
        <div>
          <h3 className="font-semibold text-slate-900">Advanced analytics are part of Pro</h3>
          <p className="mt-1 text-sm text-slate-600">
            Monthly won deal value, lead conversion and sources, deals by stage, pipeline value
            {isAdmin ? ' and employee performance' : ''}.
          </p>
        </div>
      </div>
      {isAdmin ? (
        <Link to={`/app/${organizationId}/billing`} className="text-sm font-medium text-indigo-600 hover:text-indigo-700">
          See plans
        </Link>
      ) : (
        <p className="text-sm text-slate-500">Ask an admin of your organization to upgrade.</p>
      )}
    </Card>
  )
}

function ProAnalytics({ organizationId, isAdmin }) {
  const sales = useSalesAnalytics(organizationId, true)
  const employees = useEmployeeAnalytics(organizationId, isAdmin)
  return (
    <>
      {sales.error && !sales.data ? (
        <LoadError title="We couldn't load the analytics" error={sales.error} onRetry={() => sales.refetch()} />
      ) : !sales.data ? (
        <SectionLoading label="Loading analytics" />
      ) : (
        <Suspense fallback={<SectionLoading label="Loading charts" />}>
          <SalesAnalytics sales={sales.data} isAdmin={isAdmin} />
        </Suspense>
      )}
      {isAdmin && (
        <div className="mt-4">
          {employees.error && !employees.data ? (
            <LoadError title="We couldn't load employee performance" error={employees.error} onRetry={() => employees.refetch()} />
          ) : !employees.data ? (
            <SectionLoading label="Loading employee performance" />
          ) : (
            <EmployeePerformance employees={employees.data} />
          )}
        </div>
      )}
    </>
  )
}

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

function AutoAssignCard({ organization, pro }) {
  const update = useUpdateOrganization(organization.id)
  const enabled = organization.autoAllocationEnabled
  const toggle = () =>
    update.mutate(
      { autoAllocationEnabled: !enabled },
      {
        onSuccess: () => toast.success(enabled ? 'Automatic assignment turned off' : 'Automatic assignment turned on'),
        onError: (error) => toast.error(error.message),
      },
    )

  return (
    <Card className="mt-6 flex flex-wrap items-center justify-between gap-4 p-5">
      <div>
        <h2 className="font-semibold text-slate-900">Automatic lead assignment: {pro && enabled ? 'on' : 'off'}</h2>
        <p className="mt-1 text-sm text-slate-600">
          {pro
            ? 'New leads without an assignee go to the active employee with the fewest active leads.'
            : 'Available on the Pro plan: new leads go to the employee with the fewest active leads.'}
        </p>
      </div>
      {!pro && (
        <Link to={`/app/${organization.id}/billing`} className="text-sm font-medium text-indigo-600 hover:text-indigo-700">
          See plans
        </Link>
      )}
      {pro && (
        <Button variant={enabled ? 'secondary' : 'primary'} loading={update.isPending} onClick={toggle}>
          {enabled ? 'Turn off' : 'Turn on'}
        </Button>
      )}
    </Card>
  )
}

export function DashboardPage() {
  const { organization, membership } = useCurrentOrganization()
  const { data: session } = useSession()
  const firstName = session?.user.name.split(' ')[0]
  const isAdmin = membership.role === 'ADMIN'
  const pro = hasProAccess(organization.subscription)
  const { data: stats, error } = useDashboard(organization.id)
  const figure = (value) => value ?? '–' // while loading, or if the figures can't be loaded

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Welcome back, {firstName}</h1>
      <p className="mt-1 text-sm text-slate-600">
        {organization.description || `Here is an overview of ${organization.name}.`}
      </p>

      {error && !stats && (
        <Alert title="We couldn't load the figures" className="mt-6">
          {error.message}
        </Alert>
      )}

      <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard
          icon={Target}
          label={isAdmin ? 'Active leads' : 'Your active leads'}
          value={figure(stats?.leads.active)}
          detail={stats && `${stats.leads.total} in total`}
        />
        <StatCard icon={UserCheck} label="Converted leads" value={figure(stats?.leads.converted)} />
        <StatCard icon={Contact} label={isAdmin ? 'Customers' : 'Your customers'} value={figure(stats?.customers.total)} />
        <StatCard
          icon={KanbanSquare}
          label={isAdmin ? 'Open deals' : 'Your open deals'}
          value={figure(stats?.deals.open)}
          detail={stats && `${stats.deals.total} in total`}
        />
        <StatCard
          icon={Trophy}
          label="Won Deal Value"
          value={figure(stats && formatMoney(stats.deals.wonValue))}
          detail={stats && `${stats.deals.won} won, ${stats.deals.lost} lost`}
        />
        <StatCard
          icon={ListTodo}
          label={isAdmin ? 'Open tasks' : 'Your open tasks'}
          value={figure(stats?.tasks.open)}
          detail={stats && `${stats.tasks.overdue} overdue`}
        />
        {isAdmin && (
          <StatCard icon={UserX} label="Unassigned leads" value={figure(stats?.leads.unassigned)} detail="Active leads nobody works on" />
        )}
        <StatCard
          icon={Users}
          label="Active members"
          value={organization.activeMemberCount}
          detail={organization.activeMemberCount === 1 ? 'Just you so far' : 'Including you'}
        />
        <StatCard
          icon={CreditCard}
          label="Plan"
          value={pro ? 'Pro' : 'Free'}
          detail={pro ? `Active until ${formatDate(organization.subscription.expiresAt)}` : 'Core CRM features'}
        />
      </div>

      <section className="mt-10" aria-labelledby="analytics-heading">
        <div className="mb-4 flex items-center gap-2">
          <h2 id="analytics-heading" className="text-lg font-semibold tracking-tight text-slate-900">
            {isAdmin ? 'Sales analytics' : 'Your sales analytics'}
          </h2>
          <Badge tone="indigo">Pro</Badge>
        </div>
        {pro ? (
          <ProAnalytics organizationId={organization.id} isAdmin={isAdmin} />
        ) : (
          <UpgradeCard organizationId={organization.id} isAdmin={isAdmin} />
        )}
      </section>

      <div className="mt-6">
        {stats ? (
          <RecentActivity organizationId={organization.id} items={stats.recentActivity ?? []} />
        ) : (
          !error && <SectionLoading label="Loading recent activity" />
        )}
      </div>

      {isAdmin && <AutoAssignCard organization={organization} pro={pro} />}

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
