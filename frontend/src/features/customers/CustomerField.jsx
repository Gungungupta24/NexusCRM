import { useState } from 'react'
import { SearchInput } from '../../components/listing.jsx'
import { Field, Select } from '../../components/ui.jsx'
import { useCustomers } from './customers.js'

const CUSTOMER_OPTIONS = 50

// Form field to choose a customer. The search box appears only when there are too many to list.
// `registration` is the result of react-hook-form's register().
export function CustomerField({ organizationId, label = 'Customer', emptyLabel = 'Choose a customer', emptyHint, error, registration }) {
  const [search, setSearch] = useState('')
  const [chosen, setChosen] = useState(null)
  const query = useCustomers(organizationId, { search: search || undefined, page: 1, pageSize: CUSTOMER_OPTIONS })
  const found = query.data?.customers ?? []
  // The chosen customer stays in the list even if a new search doesn't match them.
  const options = chosen && !found.some((customer) => customer.id === chosen.id) ? [chosen, ...found] : found
  const { onChange, ...field } = registration

  return (
    <div className="space-y-2">
      <Field
        label={label}
        error={error ?? query.error?.message}
        hint={query.data && !search && found.length === 0 ? emptyHint : undefined}
      >
        {(a11y) => (
          <Select
            {...a11y}
            {...field}
            onChange={(event) => {
              setChosen(options.find((customer) => customer.id === event.target.value) ?? null)
              return onChange(event)
            }}
          >
            <option value="">{query.isPending ? 'Loading customers' : emptyLabel}</option>
            {options.map((customer) => (
              <option key={customer.id} value={customer.id}>
                {customer.companyName ? `${customer.name} (${customer.companyName})` : customer.name}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {(search || query.data?.meta.total > CUSTOMER_OPTIONS) && (
        <SearchInput label="Search customers to narrow the list" value={search} onChange={setSearch} />
      )}
    </div>
  )
}
