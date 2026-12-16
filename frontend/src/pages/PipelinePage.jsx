// Sales pipeline: totals, search, assignee filter (admin) and the Kanban board.
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { FilterSelect, SearchInput } from '../components/listing.jsx'
import { Alert, Button, Card } from '../components/ui.jsx'
import { DealFormDialog } from '../features/deals/DealFormDialog.jsx'
import { DEAL_STAGE, useDealBoard } from '../features/deals/deals.js'
import { PipelineBoard } from '../features/deals/PipelineBoard.jsx'
import { useCurrentOrganization } from '../features/organizations/organizations.js'
import { useMembers } from '../features/team/team.js'
import { formatMoney, sumMoney } from '../lib/money.js'
import { useListParams } from '../lib/useListParams.js'

// Calculated from the columns, so the figures follow a moved card immediately.
function PipelineTotals({ columns }) {
  const figure = (label, detail, matches) => {
    const matching = columns.filter((column) => matches(column.stage))
    const count = matching.reduce((sum, column) => sum + column.count, 0)
    return { label, value: formatMoney(sumMoney(matching.map((column) => column.totalAmount))), detail: `${count} ${detail}` }
  }
  const figures = [
    figure('Expected pipeline value', 'open', (stage) => DEAL_STAGE[stage].open),
    figure('Won Deal Value', 'won', (stage) => stage === 'WON'),
    figure('Lost deal value', 'lost', (stage) => stage === 'LOST'),
  ]
  return (
    <Card className="mt-6">
      <dl className="grid divide-slate-100 max-sm:divide-y sm:grid-cols-3 sm:divide-x">
        {figures.map(({ label, value, detail }) => (
          <div key={label} className="px-5 py-4">
            <dt className="text-sm text-slate-500">{label}</dt>
            <dd className="mt-1 text-xl font-semibold tracking-tight break-words text-slate-900">
              {value} <span className="text-sm font-normal text-slate-500">{detail}</span>
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  )
}

function BoardSkeleton() {
  return (
    <div role="status" aria-label="Loading" className="flex animate-pulse gap-3 overflow-hidden">
      {Object.keys(DEAL_STAGE).map((stage) => (
        <div key={stage} className="h-80 w-64 shrink-0 rounded-xl bg-slate-100 lg:w-auto lg:flex-1 lg:shrink" />
      ))}
    </div>
  )
}

export function PipelinePage() {
  const { organization, membership } = useCurrentOrganization()
  const isAdmin = membership.role === 'ADMIN'
  const { params, hasFilters, setFilter, clear } = useListParams(['search', 'assignedMemberId'])
  const { data: columns, isPending, error, refetch, isPlaceholderData } = useDealBoard(organization.id, {
    search: params.search,
    assignedMemberId: params.assignedMemberId,
  })
  const { data: members } = useMembers(organization.id, { enabled: isAdmin })
  const [adding, setAdding] = useState(false)
  const isEmpty = columns?.every((column) => column.count === 0)

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Pipeline</h1>
          <p className="mt-1 text-sm text-slate-600">
            {isAdmin ? 'Every deal' : 'Deals assigned to you'}, by stage. Drag a card to move it.
          </p>
        </div>
        <Button onClick={() => setAdding(true)}>
          <Plus aria-hidden="true" className="size-4" />
          Add deal
        </Button>
      </div>

      {columns && <PipelineTotals columns={columns} />}

      <div className="mt-6 mb-4 flex flex-wrap items-center gap-3">
        <SearchInput label="Search title, customer or company" value={params.search} onChange={(value) => setFilter('search', value)} />
        {isAdmin && (
          <FilterSelect
            label="Assigned to"
            allLabel="Everyone"
            value={params.assignedMemberId}
            options={Object.fromEntries((members ?? []).map((member) => [member.id, { label: member.user.name }]))}
            onChange={(value) => setFilter('assignedMemberId', value)}
          />
        )}
        {hasFilters && (
          <Button variant="ghost" onClick={clear}>
            Clear filters
          </Button>
        )}
      </div>

      {isPending ? (
        <BoardSkeleton />
      ) : !columns ? (
        <Alert title="We couldn't load the pipeline">
          <p>{error.message}</p>
          <Button variant="secondary" size="sm" className="mt-3" onClick={() => refetch()}>
            Try again
          </Button>
        </Alert>
      ) : (
        <>
          {isEmpty && (
            <p className="mb-4 text-sm text-slate-600">
              {hasFilters ? 'No deals match these filters.' : 'No deals yet. Add one to start your pipeline.'}
            </p>
          )}
          <div className={`transition-opacity ${isPlaceholderData ? 'opacity-60' : ''}`}>
            <PipelineBoard organizationId={organization.id} columns={columns} />
          </div>
        </>
      )}

      {adding && <DealFormDialog organizationId={organization.id} isAdmin={isAdmin} onClose={() => setAdding(false)} />}
    </>
  )
}
