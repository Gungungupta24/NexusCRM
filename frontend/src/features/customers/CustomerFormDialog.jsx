import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { toast } from 'sonner'
import { Dialog } from '../../components/Dialog.jsx'
import { Alert, Button, Field, Input, Select, Textarea } from '../../components/ui.jsx'
import { applyServerErrors, formErrorMessage, pickDirty } from '../../lib/forms.js'
import { CUSTOMER_STATUS, customerSchema, useSaveCustomer } from './customers.js'

// Adds a customer, or edits the one passed in `customer`.
export function CustomerFormDialog({ organizationId, customer, onClose, onSaved }) {
  const save = useSaveCustomer(organizationId, customer?.id)
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, dirtyFields },
  } = useForm({
    resolver: zodResolver(customerSchema),
    defaultValues: {
      name: customer?.name ?? '',
      email: customer?.email ?? '',
      phone: customer?.phone ?? '',
      companyName: customer?.companyName ?? '',
      address: customer?.address ?? '',
      status: customer?.status ?? 'ACTIVE',
      notes: customer?.notes ?? '',
    },
  })

  const onSubmit = (values) => {
    const payload = customer ? pickDirty(values, dirtyFields) : values
    if (Object.keys(payload).length === 0) return onClose()
    return save.mutate(payload, {
      onSuccess: (saved) => {
        toast.success(customer ? 'Customer updated' : `${saved.name} added`)
        onClose()
        onSaved?.(saved)
      },
      onError: (error) => applyServerErrors(error, setError),
    })
  }

  const formError = formErrorMessage(save.error)

  return (
    <Dialog title={customer ? 'Edit customer' : 'Add customer'} onClose={onClose}>
      <form noValidate onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        {formError && <Alert>{formError}</Alert>}
        <Field label="Name" error={errors.name?.message}>
          {(a11y) => <Input data-autofocus autoComplete="off" {...a11y} {...register('name')} />}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Email" hint="Email or phone required" error={errors.email?.message}>
            {(a11y) => <Input type="email" autoComplete="off" {...a11y} {...register('email')} />}
          </Field>
          <Field label="Phone" hint="Email or phone required" error={errors.phone?.message}>
            {(a11y) => <Input type="tel" autoComplete="off" {...a11y} {...register('phone')} />}
          </Field>
          <Field label="Company (optional)" error={errors.companyName?.message}>
            {(a11y) => <Input autoComplete="off" {...a11y} {...register('companyName')} />}
          </Field>
          <Field label="Status" error={errors.status?.message}>
            {(a11y) => (
              <Select {...a11y} {...register('status')}>
                {Object.entries(CUSTOMER_STATUS).map(([value, { label }]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        <Field label="Address (optional)" error={errors.address?.message}>
          {(a11y) => <Textarea rows={2} {...a11y} {...register('address')} />}
        </Field>
        <Field label="Summary (optional)" error={errors.notes?.message}>
          {(a11y) => <Textarea rows={3} {...a11y} {...register('notes')} />}
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={save.isPending}>
            {customer ? 'Save changes' : 'Add customer'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
