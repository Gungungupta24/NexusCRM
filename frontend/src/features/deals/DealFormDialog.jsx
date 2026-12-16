import { zodResolver } from '@hookform/resolvers/zod'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { toast } from 'sonner'
import { Dialog } from '../../components/Dialog.jsx'
import { SearchInput } from '../../components/listing.jsx'
import { Alert, Button, Field, Input, Select, Textarea } from '../../components/ui.jsx'
import { applyServerErrors, formErrorMessage, pickDirty } from '../../lib/forms.js'
import { useCustomers } from '../customers/customers.js'
import { useMembers } from '../team/team.js'
import { dealSchema, useSaveDeal } from './deals.js'

const CUSTOMER_OPTIONS = 50

// The customer of a new deal. The search box appears only when there are too many to list.
function CustomerField({ organizationId, error, registration }) {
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
        label="Customer"
        error={error ?? query.error?.message}
        hint={query.data && !search && found.length === 0 ? 'There are no customers yet. Add a customer first.' : undefined}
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
            <option value="">{query.isPending ? 'Loading customers' : 'Choose a customer'}</option>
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

// Adds a deal (for `customer`, if given) or edits the one passed in `deal`.
// The stage and assignee of an existing deal are changed on its page.
export function DealFormDialog({ organizationId, isAdmin, customer, deal, onClose }) {
  const save = useSaveDeal(organizationId, deal?.id)
  const choosesAssignee = isAdmin && !deal
  const members = useMembers(organizationId, { enabled: choosesAssignee })
  const fixedCustomer = deal?.customer ?? customer
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, dirtyFields },
  } = useForm({
    resolver: zodResolver(dealSchema),
    defaultValues: {
      title: deal?.title ?? '',
      customerId: fixedCustomer?.id ?? '',
      amount: deal?.amount ?? '',
      expectedClosingDate: deal?.expectedClosingDate ?? '',
      description: deal?.description ?? '',
      ...(choosesAssignee ? { assignedMemberId: '' } : {}),
    },
  })

  const onSubmit = ({ assignedMemberId, ...values }) => {
    const payload = deal
      ? pickDirty(values, dirtyFields)
      : { ...values, ...(assignedMemberId ? { assignedMemberId } : {}) } // nobody chosen: the creator
    if (Object.keys(payload).length === 0) return onClose()
    return save.mutate(payload, {
      onSuccess: (saved) => {
        toast.success(deal ? 'Deal updated' : `${saved.title} added`)
        onClose()
      },
      onError: (error) => applyServerErrors(error, setError),
    })
  }

  const formError = formErrorMessage(save.error)

  return (
    <Dialog title={deal ? 'Edit deal' : 'Add deal'} onClose={onClose}>
      <form noValidate onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        {formError && <Alert>{formError}</Alert>}
        <Field label="Title" error={errors.title?.message}>
          {(a11y) => <Input data-autofocus autoComplete="off" placeholder="Website redesign" {...a11y} {...register('title')} />}
        </Field>
        {fixedCustomer ? (
          <p className="text-sm text-slate-600">
            Customer: <span className="font-medium text-slate-900">{fixedCustomer.name}</span>
          </p>
        ) : (
          <CustomerField organizationId={organizationId} error={errors.customerId?.message} registration={register('customerId')} />
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Deal value (₹)" error={errors.amount?.message}>
            {(a11y) => <Input inputMode="decimal" autoComplete="off" placeholder="45000" {...a11y} {...register('amount')} />}
          </Field>
          <Field label="Closing date (optional)" error={errors.expectedClosingDate?.message}>
            {(a11y) => <Input type="date" min="2000-01-01" max="2100-12-31" {...a11y} {...register('expectedClosingDate')} />}
          </Field>
        </div>
        {choosesAssignee && (
          <Field label="Assign to" error={errors.assignedMemberId?.message ?? members.error?.message}>
            {(a11y) => (
              <Select {...a11y} {...register('assignedMemberId')}>
                <option value="">Me</option>
                {members.data
                  ?.filter((member) => member.isActive)
                  .map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.user.name}
                    </option>
                  ))}
              </Select>
            )}
          </Field>
        )}
        <Field label="Description (optional)" error={errors.description?.message}>
          {(a11y) => <Textarea rows={3} {...a11y} {...register('description')} />}
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={save.isPending}>
            {deal ? 'Save changes' : 'Add deal'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
