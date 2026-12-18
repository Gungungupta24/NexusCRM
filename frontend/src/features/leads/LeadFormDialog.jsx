import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { toast } from 'sonner'
import { Dialog } from '../../components/Dialog.jsx'
import { Alert, Button, Field, Input, Select, Textarea } from '../../components/ui.jsx'
import { applyServerErrors, formErrorMessage, pickDirty } from '../../lib/forms.js'
import { useMembers } from '../team/team.js'
import { LEAD_PRIORITY, LEAD_SOURCE, leadSchema, newLeadSchema, useSaveLead } from './leads.js'

const optionsOf = (labels) =>
  Object.entries(labels).map(([value, { label }]) => (
    <option key={value} value={value}>
      {label}
    </option>
  ))

// Admin-only. Adds a lead, or edits the one passed in `lead`.
// Status and assignee of an existing lead are changed on its page.
export function LeadFormDialog({ organizationId, lead, autoAssign = false, onClose, onSaved }) {
  const save = useSaveLead(organizationId, lead?.id)
  const members = useMembers(organizationId, { enabled: !lead })
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, dirtyFields },
  } = useForm({
    resolver: zodResolver(lead ? leadSchema : newLeadSchema),
    defaultValues: {
      name: lead?.name ?? '',
      email: lead?.email ?? '',
      phone: lead?.phone ?? '',
      companyName: lead?.companyName ?? '',
      source: lead?.source ?? 'WEBSITE',
      priority: lead?.priority ?? 'MEDIUM',
      description: lead?.description ?? '',
      ...(lead ? {} : { assignedMemberId: '' }),
    },
  })

  const onSubmit = (values) => {
    const payload = lead ? pickDirty(values, dirtyFields) : { ...values, assignedMemberId: values.assignedMemberId || null }
    if (Object.keys(payload).length === 0) return onClose()
    return save.mutate(payload, {
      onSuccess: (saved) => {
        toast.success(lead ? 'Lead updated' : `${saved.name} added`)
        onClose()
        onSaved?.(saved)
      },
      onError: (error) => applyServerErrors(error, setError),
    })
  }

  const formError = formErrorMessage(save.error)

  return (
    <Dialog title={lead ? 'Edit lead' : 'Add lead'} onClose={onClose}>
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
          <Field label="Source" error={errors.source?.message}>
            {(a11y) => (
              <Select {...a11y} {...register('source')}>
                {optionsOf(LEAD_SOURCE)}
              </Select>
            )}
          </Field>
          <Field label="Priority" error={errors.priority?.message}>
            {(a11y) => (
              <Select {...a11y} {...register('priority')}>
                {optionsOf(LEAD_PRIORITY)}
              </Select>
            )}
          </Field>
          {!lead && (
            <Field label="Assign to" error={errors.assignedMemberId?.message ?? members.error?.message}>
              {(a11y) => (
                <Select {...a11y} {...register('assignedMemberId')}>
                  <option value="">{autoAssign ? 'Automatic (fewest active leads)' : 'Nobody yet'}</option>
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
        </div>
        <Field label="What are they interested in? (optional)" error={errors.description?.message}>
          {(a11y) => <Textarea rows={3} {...a11y} {...register('description')} />}
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={save.isPending}>
            {lead ? 'Save changes' : 'Add lead'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
