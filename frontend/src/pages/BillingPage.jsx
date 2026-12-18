// Admin-only: current plan and usage, the two plans, and the payment history.
import { Check } from 'lucide-react'
import { toast } from 'sonner'
import { ListCard } from '../components/listing.jsx'
import { Alert, Badge, Button, Card, Spinner } from '../components/ui.jsx'
import { PAYMENT_STATUS, useBuyPro, usePayments, useSubscription } from '../features/billing/billing.js'
import { useCurrentOrganization } from '../features/organizations/organizations.js'
import { formatDate, formatDateTime } from '../lib/format.js'
import { formatPaise } from '../lib/money.js'
import { useListParams } from '../lib/useListParams.js'

const RESOURCE_LABELS = { members: 'Active members', activeCustomers: 'Active customers', activeLeads: 'Active leads' }

const PLAN_FEATURES = {
  FREE: ['Manual lead assignment', 'Sales pipeline', 'Follow-up tasks', 'Basic dashboard'],
  PRO: ['Automatic lead assignment', 'Task reminders in the app and by email'],
}

const limitText = (limit, label) => `${limit === null ? 'Unlimited' : `Up to ${limit}`} ${label.toLowerCase()}`

function Usage({ label, used, limit }) {
  const full = limit !== null && used >= limit
  return (
    <div>
      <div className="flex justify-between gap-3 text-sm">
        <span className="text-slate-600">{label}</span>
        <span className={full ? 'font-medium text-amber-700' : 'font-medium text-slate-900'}>
          {used} {limit === null ? '(no limit)' : `of ${limit}`}
        </span>
      </div>
      {limit !== null && (
        <div aria-hidden="true" className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
          <div
            className={`h-full rounded-full ${full ? 'bg-amber-500' : 'bg-indigo-600'}`}
            style={{ width: `${Math.min(100, (used / limit) * 100)}%` }}
          />
        </div>
      )}
    </div>
  )
}

function CurrentPlan({ subscription, usage, plans }) {
  const plan = plans[subscription.effectivePlan]
  const overLimit = Object.keys(RESOURCE_LABELS).some((key) => plan.limits[key] !== null && usage[key] > plan.limits[key])

  let period = 'Free of charge, without an end date.'
  if (subscription.effectivePlan === 'PRO') period = `Active until ${formatDateTime(subscription.expiresAt)}. It does not renew by itself.`
  else if (subscription.status === 'EXPIRED') period = `Your Pro plan ended on ${formatDate(subscription.expiresAt)}.`

  return (
    <Card className="p-5">
      <div className="flex items-center gap-2">
        <h2 className="font-semibold text-slate-900">Current plan: {plan.name}</h2>
        {subscription.status === 'EXPIRED' && <Badge tone="amber">Pro expired</Badge>}
      </div>
      <p className="mt-1 text-sm text-slate-600">{period}</p>
      <div className="mt-5 grid gap-5 sm:grid-cols-3">
        {Object.entries(RESOURCE_LABELS).map(([key, label]) => (
          <Usage key={key} label={label} used={usage[key]} limit={plan.limits[key]} />
        ))}
      </div>
      {overLimit && (
        <Alert tone="info" className="mt-5">
          You have more than the {plan.name} plan includes. Nothing is deleted and everything stays available, but you can&apos;t
          add more until you are below the limit or upgrade.
        </Alert>
      )}
    </Card>
  )
}

function PlanCard({ id, plan, current, children }) {
  const features = [...Object.entries(RESOURCE_LABELS).map(([key, label]) => limitText(plan.limits[key], label)), ...PLAN_FEATURES[id]]
  return (
    <Card className="flex flex-col p-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold text-slate-900">{plan.name}</h3>
        {current && <Badge tone="green">Current plan</Badge>}
      </div>
      <p className="mt-2">
        <span className="text-3xl font-semibold tracking-tight text-slate-900">{formatPaise(plan.priceInPaise ?? 0)}</span>
        {plan.validityDays && <span className="text-sm text-slate-600"> for {plan.validityDays} days</span>}
      </p>
      <ul className="mt-4 mb-5 space-y-2 text-sm text-slate-700">
        {id === 'PRO' && <li className="font-medium">Everything in Free, plus:</li>}
        {features.map((feature) => (
          <li key={feature} className="flex gap-2">
            <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-indigo-600" />
            {feature}
          </li>
        ))}
      </ul>
      <div className="mt-auto">{children}</div>
    </Card>
  )
}

function PurchaseError({ error }) {
  if (!error.afterPayment) return <Alert>{error.message}</Alert>
  return (
    <Alert title="We couldn't confirm your payment yet">
      <p>{error.message.replace(/\.?$/, '.')}</p>
      <p className="mt-1">
        If you were charged, you don&apos;t have to pay again: press the button once more in a minute, and we look for your payment
        first.
      </p>
    </Alert>
  )
}

function Plans({ organization, overview }) {
  const { subscription, plans, paymentsEnabled } = overview
  const buy = useBuyPro(organization)
  const isPro = subscription.effectivePlan === 'PRO'
  const { validityDays } = plans.PRO

  const onBuy = () =>
    buy.mutate(undefined, {
      onSuccess: (result) => {
        if (result === 'paid') toast.success(`Payment received: ${validityDays} days of Pro were added`)
        else toast.info('Payment cancelled. You were not charged.')
      },
    })

  return (
    <section aria-labelledby="plans-heading">
      <h2 id="plans-heading" className="font-semibold text-slate-900">
        Plans
      </h2>
      {buy.isError && (
        <div className="mt-3">
          <PurchaseError error={buy.error} />
        </div>
      )}
      <div className="mt-3 grid gap-4 md:grid-cols-2">
        <PlanCard id="FREE" plan={plans.FREE} current={!isPro} />
        <PlanCard id="PRO" plan={plans.PRO} current={isPro}>
          <Button className="w-full" disabled={!paymentsEnabled} loading={buy.isPending} onClick={onBuy}>
            {isPro ? `Extend by ${validityDays} days` : 'Upgrade to Pro'}
          </Button>
          <p className="mt-2 text-xs text-slate-500">
            {paymentsEnabled
              ? `One-time payment through Razorpay (test mode, no real money). ${isPro ? 'The days are added to your remaining time.' : 'No automatic renewal.'}`
              : 'Payments are not set up on this server yet.'}
          </p>
        </PlanCard>
      </div>
    </section>
  )
}

const HEADERS = ['Date', 'Plan', 'Amount', 'Status', 'Period', 'Started by', 'Payment ID']

function PaymentHistory({ organizationId }) {
  const { params, setPage } = useListParams([])
  const query = usePayments(organizationId, { page: params.page, pageSize: 10 })

  return (
    <section aria-labelledby="history-heading">
      <h2 id="history-heading" className="mb-3 font-semibold text-slate-900">
        Payment history
      </h2>
      <ListCard
        query={query}
        rows={query.data?.payments ?? []}
        headers={HEADERS}
        setPage={setPage}
        empty={<p className="text-sm text-slate-600">No payments yet.</p>}
        renderRow={(payment) => {
          const status = PAYMENT_STATUS[payment.status]
          return (
            <tr key={payment.id}>
              <td className="px-5 py-3 whitespace-nowrap text-slate-600">{formatDateTime(payment.createdAt)}</td>
              <td className="px-5 py-3 text-slate-900">{payment.plan === 'PRO' ? 'Pro' : 'Free'}</td>
              <td className="px-5 py-3 whitespace-nowrap font-medium text-slate-900">{formatPaise(payment.amountInPaise)}</td>
              <td className="px-5 py-3">
                <Badge tone={status.tone}>{status.label}</Badge>
                {payment.failureReason && <p className="mt-1 max-w-56 text-xs text-slate-500">{payment.failureReason}</p>}
              </td>
              <td className="px-5 py-3 whitespace-nowrap text-slate-600">
                {payment.periodStart ? `${formatDate(payment.periodStart)} – ${formatDate(payment.periodEnd)}` : '–'}
              </td>
              <td className="px-5 py-3 text-slate-600">{payment.initiatedBy.user.name}</td>
              <td className="px-5 py-3 font-mono text-xs text-slate-500">{payment.razorpayPaymentId ?? '–'}</td>
            </tr>
          )
        }}
      />
    </section>
  )
}

export function BillingPage() {
  const { organization } = useCurrentOrganization()
  const { data: overview, isPending, isError, error, refetch } = useSubscription(organization.id)

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Billing</h1>
      <p className="mt-1 text-sm text-slate-600">Plan, usage and payments of {organization.name}.</p>
      <div className="mt-8 space-y-8">
        {isPending && <Spinner label="Loading your plan" />}
        {isError && !overview && (
          <Alert title="We couldn't load your plan">
            <p>{error.message}</p>
            <Button variant="secondary" size="sm" className="mt-3" onClick={() => refetch()}>
              Try again
            </Button>
          </Alert>
        )}
        {overview && (
          <>
            <CurrentPlan {...overview} />
            <Plans organization={organization} overview={overview} />
          </>
        )}
        <PaymentHistory organizationId={organization.id} />
      </div>
    </>
  )
}
