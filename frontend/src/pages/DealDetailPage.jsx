// One deal: details, stage, assignment (admin), edit, delete (admin) and its history.
import { Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { ConfirmDialog } from '../components/Dialog.jsx'
import { BackLink, DetailList, DetailLoading, Pagination } from '../components/listing.jsx'
import { Alert, Badge, Button, Card, Field, Select, Spinner } from '../components/ui.jsx'
import { DealFormDialog } from '../features/deals/DealFormDialog.jsx'
import { DEAL_STAGE, isOverdue, useDeal, useDealActivity, useDeleteDeal, useMoveDeal, useSaveDeal } from '../features/deals/deals.js'
import { useCurrentOrganization } from '../features/organizations/organizations.js'
import { useMembers } from '../features/team/team.js'
import { formatDate, formatDateTime, formatDay } from '../lib/format.js'
import { formatMoney } from '../lib/money.js'

const showError = (error) => toast.error(error.message)

function StageField({ organizationId, deal }) {
  const move = useMoveDeal(organizationId, {
    onSuccess: (saved) => toast.success(`Moved to ${DEAL_STAGE[saved.stage].label}`),
    onError: showError,
  })
  return (
    <Field label="Stage">
      {(a11y) => (
        <Select
          {...a11y}
          // While saving, show the chosen stage; if it fails, the real one comes back.
          value={move.isPending ? move.variables.stage : deal.stage}
          disabled={move.isPending}
          onChange={(event) => move.mutate({ deal, stage: event.target.value })}
        >
          {Object.entries(DEAL_STAGE).map(([value, { label }]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
      )}
    </Field>
  )
}

function AssigneeField({ organizationId, deal }) {
  const { data: members, error } = useMembers(organizationId)
  const save = useSaveDeal(organizationId, deal.id)
  const current = deal.assignedMember
  const active = members?.filter((member) => member.isActive) ?? []

  return (
    <Field label="Assigned to" error={error?.message}>
      {(a11y) => (
        <Select
          {...a11y}
          value={save.isPending ? save.variables.assignedMemberId : current.id}
          disabled={save.isPending || !members}
          onChange={(event) =>
            save.mutate(
              { assignedMemberId: event.target.value },
              { onSuccess: (saved) => toast.success(`Assigned to ${saved.assignedMember.user.name}`), onError: showError },
            )
          }
        >
          {/* The assignee may be deactivated (or the list still loading): keep them visible. */}
          {!active.some((member) => member.id === current.id) && (
            <option value={current.id} disabled>
              {current.user.name}
              {current.isActive ? '' : ' (deactivated)'}
            </option>
          )}
          {active.map((member) => (
            <option key={member.id} value={member.id}>
              {member.user.name}
            </option>
          ))}
        </Select>
      )}
    </Field>
  )
}

const FIELD_LABELS = { title: 'title', description: 'description', expectedClosingDate: 'closing date' }

function describeActivity({ action, details }) {
  switch (action) {
    case 'deal.created':
      return `created the deal with a value of ${formatMoney(details.amount)}`
    case 'deal.stage_changed':
      return `moved it from ${DEAL_STAGE[details.from].label} to ${DEAL_STAGE[details.to].label}`
    case 'deal.assigned':
      return `reassigned it from ${details.from} to ${details.to}`
    case 'deal.updated': {
      const others = details.changedFields.filter((field) => field !== 'amount').map((field) => FIELD_LABELS[field])
      return [
        details.amount && `changed the value from ${formatMoney(details.amount.from)} to ${formatMoney(details.amount.to)}`,
        others.length > 0 && `edited the ${others.join(', ')}`,
      ]
        .filter(Boolean)
        .join(' and ')
    }
    default:
      return 'changed the deal'
  }
}

function ActivityCard({ organizationId, dealId }) {
  const [page, setPage] = useState(1)
  const { data, isPending, isError, error } = useDealActivity(organizationId, dealId, page)
  return (
    <Card>
      <h2 className="border-b border-slate-100 p-5 font-semibold">History</h2>
      {isPending ? (
        <Spinner label="Loading history" className="p-5" />
      ) : isError ? (
        <Alert className="m-5">{error.message}</Alert>
      ) : data.activity.length === 0 ? (
        <p className="p-5 text-sm text-slate-500">No changes recorded yet.</p>
      ) : (
        <>
          <ul className="divide-y divide-slate-100">
            {data.activity.map((entry) => (
              <li key={entry.id} className="px-5 py-3 text-sm text-slate-700">
                <p className="break-words">
                  <span className="font-medium text-slate-900">{entry.actorName ?? 'NexusCRM'}</span> {describeActivity(entry)}
                </p>
                <p className="mt-0.5 text-slate-500">{formatDateTime(entry.createdAt)}</p>
              </li>
            ))}
          </ul>
          {data.meta.totalPages > 1 && <Pagination meta={data.meta} onPageChange={setPage} />}
        </>
      )}
    </Card>
  )
}

export function DealDetailPage() {
  const { organization, membership } = useCurrentOrganization()
  const { dealId } = useParams()
  const { data: deal, isPending, isError, error } = useDeal(organization.id, dealId)
  const remove = useDeleteDeal(organization.id, dealId)
  const [dialog, setDialog] = useState(null) // 'edit' | 'delete'
  const navigate = useNavigate()
  const basePath = `/app/${organization.id}`
  const isAdmin = membership.role === 'ADMIN'
  const closeDialog = () => setDialog(null)

  if (isPending) return <DetailLoading />
  if (isError) {
    return (
      <div className="space-y-4">
        <BackLink to={`${basePath}/deals`}>Pipeline</BackLink>
        <Alert title={error.status === 404 ? 'Deal not found' : "We couldn't load this deal"}>
          {error.status === 404 ? 'It may have been deleted or assigned to someone else.' : error.message}
        </Alert>
      </div>
    )
  }

  const stage = DEAL_STAGE[deal.stage]
  return (
    <>
      <BackLink to={`${basePath}/deals`}>Pipeline</BackLink>
      <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight break-words">{deal.title}</h1>
          <div className="mt-2 flex gap-2">
            <Badge tone={stage.tone}>{stage.label}</Badge>
            {isOverdue(deal) && <Badge tone="red">Overdue</Badge>}
          </div>
        </div>
        <div className="flex gap-2">
          {isAdmin && (
            <Button variant="secondary" onClick={() => setDialog('delete')}>
              <Trash2 aria-hidden="true" className="size-4" />
              Delete
            </Button>
          )}
          <Button variant="secondary" onClick={() => setDialog('edit')}>
            <Pencil aria-hidden="true" className="size-4" />
            Edit
          </Button>
        </div>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_18rem] lg:items-start">
        <Card className="space-y-4 p-5 lg:order-last">
          <StageField organizationId={organization.id} deal={deal} />
          {isAdmin && <AssigneeField organizationId={organization.id} deal={deal} />}
        </Card>
        <div className="min-w-0 space-y-6">
          <Card className="p-5">
            <DetailList
              items={[
                ['Deal value', formatMoney(deal.amount)],
                [
                  'Customer',
                  deal.customer.archivedAt ? (
                    `${deal.customer.name} (archived)`
                  ) : (
                    <Link to={`${basePath}/customers/${deal.customer.id}`} className="font-medium text-indigo-600 hover:text-indigo-700">
                      {deal.customer.name}
                    </Link>
                  ),
                ],
                ['Expected closing date', formatDay(deal.expectedClosingDate)],
                ...(stage.open ? [] : [['Closed', formatDate(deal.closedAt)]]),
                ...(isAdmin ? [] : [['Assigned to', deal.assignedMember.user.name]]),
                ['Added', `${formatDate(deal.createdAt)} by ${deal.createdBy.user.name}`],
                ['Description', deal.description],
              ]}
            />
          </Card>
          <ActivityCard key={deal.id} organizationId={organization.id} dealId={deal.id} />
        </div>
      </div>

      {dialog === 'edit' && <DealFormDialog organizationId={organization.id} isAdmin={isAdmin} deal={deal} onClose={closeDialog} />}
      {dialog === 'delete' && (
        <ConfirmDialog
          title={`Delete ${deal.title}?`}
          confirmLabel="Delete deal"
          variant="danger"
          mutation={remove}
          onClose={closeDialog}
          onConfirm={() =>
            remove.mutate(undefined, {
              onSuccess: () => {
                toast.success(`${deal.title} deleted`)
                navigate(`${basePath}/deals`, { replace: true })
              },
            })
          }
        >
          The deal is removed permanently and no longer counts in any total. To keep it as history, move it to Lost instead.
        </ConfirmDialog>
      )}
    </>
  )
}
