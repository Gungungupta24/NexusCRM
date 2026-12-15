// Customer list: search, status filter, server-side pagination, add customer.
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { FilterSelect, ListCard, SearchInput } from '../components/listing.jsx'
import { Badge, Button } from '../components/ui.jsx'
import { CustomerFormDialog } from '../features/customers/CustomerFormDialog.jsx'
import { CUSTOMER_STATUS, useCustomers } from '../features/customers/customers.js'
import { useCurrentOrganization } from '../features/organizations/organizations.js'
import { formatDate } from '../lib/format.js'
import { useListParams } from '../lib/useListParams.js'

export function CustomersPage() {
  const { organization, membership } = useCurrentOrganization()
  const { params, hasFilters, setFilter, setPage, clear } = useListParams(['search', 'status'])
  const query = useCustomers(organization.id, params)
  const [adding, setAdding] = useState(false)
  const navigate = useNavigate()
  const isAdmin = membership.role === 'ADMIN'

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Customers</h1>
          <p className="mt-1 text-sm text-slate-600">
            {isAdmin ? `Everyone ${organization.name} does business with.` : 'Customers you added, converted or have a deal with.'}
          </p>
        </div>
        <Button onClick={() => setAdding(true)}>
          <Plus aria-hidden="true" className="size-4" />
          Add customer
        </Button>
      </div>

      <div className="mt-6 mb-4 flex flex-wrap items-center gap-3">
        <SearchInput label="Search name, email, phone or company" value={params.search} onChange={(value) => setFilter('search', value)} />
        <FilterSelect label="Status" allLabel="All statuses" value={params.status} options={CUSTOMER_STATUS} onChange={(value) => setFilter('status', value)} />
        {hasFilters && (
          <Button variant="ghost" onClick={clear}>
            Clear filters
          </Button>
        )}
      </div>

      <ListCard
        query={query}
        rows={query.data?.customers ?? []}
        setPage={setPage}
        headers={['Customer', 'Email', 'Phone', 'Status', 'Added']}
        empty={
          <>
            <p className="font-medium">{hasFilters ? 'No customers match these filters' : 'No customers yet'}</p>
            <p className="mt-1 text-sm text-slate-600">
              {hasFilters ? 'Try a different search or clear the filters.' : 'Add one here, or convert a lead when it becomes a customer.'}
            </p>
          </>
        }
        renderRow={(customer) => (
          <tr key={customer.id} className="hover:bg-slate-50">
            <td className="max-w-72 px-5 py-3">
              <Link to={`/app/${organization.id}/customers/${customer.id}`} className="block truncate font-medium text-slate-900 hover:text-indigo-700">
                {customer.name}
              </Link>
              <p className="truncate text-slate-500">{customer.companyName}</p>
            </td>
            <td className="max-w-64 truncate px-5 py-3 text-slate-600">{customer.email ?? '—'}</td>
            <td className="px-5 py-3 whitespace-nowrap text-slate-600">{customer.phone ?? '—'}</td>
            <td className="px-5 py-3">
              <Badge tone={CUSTOMER_STATUS[customer.status].tone}>{CUSTOMER_STATUS[customer.status].label}</Badge>
            </td>
            <td className="px-5 py-3 whitespace-nowrap text-slate-600">{formatDate(customer.createdAt)}</td>
          </tr>
        )}
      />

      {adding && (
        <CustomerFormDialog
          organizationId={organization.id}
          onClose={() => setAdding(false)}
          onSaved={(customer) => navigate(`/app/${organization.id}/customers/${customer.id}`)}
        />
      )}
    </>
  )
}
