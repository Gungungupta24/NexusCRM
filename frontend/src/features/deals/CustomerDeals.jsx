// The deals of one customer, on the customer page. Employees see only their own (API rule).
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { Pagination } from '../../components/listing.jsx'
import { Alert, Badge, Button, Card, Spinner } from '../../components/ui.jsx'
import { formatMoney } from '../../lib/money.js'
import { DealFormDialog } from './DealFormDialog.jsx'
import { DEAL_STAGE, useDeals } from './deals.js'

export function CustomerDeals({ organizationId, customer, isAdmin }) {
  const [page, setPage] = useState(1)
  const [adding, setAdding] = useState(false)
  const { data, isPending, isError, error } = useDeals(organizationId, { customerId: customer.id, page, pageSize: 10 })

  return (
    <Card>
      <div className="flex items-center justify-between gap-4 border-b border-slate-100 p-5">
        <h2 className="font-semibold">{isAdmin ? 'Deals' : 'Your deals'}</h2>
        <Button variant="secondary" size="sm" onClick={() => setAdding(true)}>
          <Plus aria-hidden="true" className="size-4" />
          Add deal
        </Button>
      </div>
      {isPending ? (
        <Spinner label="Loading deals" className="p-5" />
      ) : isError ? (
        <Alert className="m-5">{error.message}</Alert>
      ) : data.deals.length === 0 ? (
        <p className="p-5 text-sm text-slate-500">No deals with this customer yet.</p>
      ) : (
        <>
          <ul className="divide-y divide-slate-100">
            {data.deals.map((deal) => (
              <li key={deal.id} className="flex items-center justify-between gap-4 px-5 py-3 text-sm">
                <Link to={`/app/${organizationId}/deals/${deal.id}`} className="min-w-0 truncate font-medium text-slate-900 hover:text-indigo-700">
                  {deal.title}
                </Link>
                <span className="flex shrink-0 items-center gap-3">
                  {formatMoney(deal.amount)}
                  <Badge tone={DEAL_STAGE[deal.stage].tone}>{DEAL_STAGE[deal.stage].label}</Badge>
                </span>
              </li>
            ))}
          </ul>
          {data.meta.totalPages > 1 && <Pagination meta={data.meta} onPageChange={setPage} />}
        </>
      )}
      {adding && <DealFormDialog organizationId={organizationId} isAdmin={isAdmin} customer={customer} onClose={() => setAdding(false)} />}
    </Card>
  )
}
