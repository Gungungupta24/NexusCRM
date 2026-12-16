import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { Dialog } from '../../components/Dialog.jsx'
import { Alert, Button, Field, Input, Select, Textarea } from '../../components/ui.jsx'
import { formatDateTime, fromLocalInput, hasProAccess, toLocalInput } from '../../lib/format.js'
import { applyServerErrors, formErrorMessage, pickDirty, rejectIncompleteDates } from '../../lib/forms.js'
import { CustomerField } from '../customers/CustomerField.jsx'
import { useMembers } from '../team/team.js'
import { TASK_STATUS, taskSchema, useSaveTask } from './tasks.js'

const MOMENT_FIELDS = ['dueDate', 'reminderAt']

// The form works with local time, the API with UTC.
const toPayload = (values) =>
  Object.fromEntries(Object.entries(values).map(([key, value]) => [key, MOMENT_FIELDS.includes(key) ? fromLocalInput(value) : value]))

function RelatedRecord({ organizationId, customer, lead }) {
  const record = customer ?? lead
  if (!record) return null
  return (
    <p className="text-sm text-slate-600">
      {customer ? 'Customer' : 'Lead'}:{' '}
      {record.archivedAt ? (
        <span className="font-medium text-slate-900">{record.name} (archived)</span>
      ) : (
        <Link
          to={`/app/${organizationId}/${customer ? 'customers' : 'leads'}/${record.id}`}
          className="font-medium text-indigo-600 hover:text-indigo-700"
        >
          {record.name}
        </Link>
      )}
    </p>
  )
}

// Adds a task (for `customer` or `lead`, if given) or edits the one passed in `task`.
export function TaskFormDialog({ organization, isAdmin, customer, lead, task, onDelete, onClose }) {
  const save = useSaveTask(organization.id, task?.id)
  const members = useMembers(organization.id, { enabled: isAdmin })
  const current = task?.assignedMember
  // The current assignee is always listed, even if deactivated or while the list is loading:
  // the select needs an option for its value from the start.
  const otherMembers = members.data?.filter((member) => member.isActive && member.id !== current?.id) ?? []
  // Without Pro, an existing reminder can still be removed.
  const canSetReminder = hasProAccess(organization.subscription) || Boolean(task?.reminderAt)
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, dirtyFields },
  } = useForm({
    resolver: rejectIncompleteDates(zodResolver(taskSchema)),
    defaultValues: {
      title: task?.title ?? '',
      description: task?.description ?? '',
      dueDate: toLocalInput(task?.dueDate),
      reminderAt: toLocalInput(task?.reminderAt),
      ...(task ? { status: task.status } : { customerId: customer?.id ?? '' }),
      ...(isAdmin ? { assignedMemberId: current?.id ?? '' } : {}),
    },
  })

  const onSubmit = ({ customerId, assignedMemberId, ...values }) => {
    const payload = toPayload(
      task
        ? pickDirty({ ...values, assignedMemberId }, dirtyFields)
        : {
            ...values,
            ...(assignedMemberId ? { assignedMemberId } : {}), // nobody chosen: the creator
            ...(customerId ? { customerId } : {}),
            ...(lead ? { leadId: lead.id } : {}),
          },
    )
    if (Object.keys(payload).length === 0) return onClose()
    return save.mutate(payload, {
      onSuccess: () => {
        toast.success(task ? 'Task updated' : 'Task added')
        onClose()
      },
      onError: (error) => applyServerErrors(error, setError),
    })
  }

  const formError = formErrorMessage(save.error)
  let reminderHint
  if (!canSetReminder) reminderHint = 'Automatic reminders are part of the Pro plan.'
  else if (task?.reminderSentAt) reminderHint = `Reminder sent ${formatDateTime(task.reminderSentAt)}`

  return (
    <Dialog title={task ? 'Edit task' : 'Add task'} onClose={onClose}>
      <form noValidate onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        {formError && <Alert>{formError}</Alert>}
        <Field label="Title" error={errors.title?.message}>
          {(a11y) => <Input data-autofocus autoComplete="off" placeholder="Call about the proposal" {...a11y} {...register('title')} />}
        </Field>
        {task || customer || lead ? (
          <RelatedRecord organizationId={organization.id} customer={task ? task.customer : customer} lead={task ? task.lead : lead} />
        ) : (
          <CustomerField
            organizationId={organization.id}
            label="Customer (optional)"
            emptyLabel="No customer"
            error={errors.customerId?.message}
            registration={register('customerId')}
          />
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Due" error={errors.dueDate?.message}>
            {(a11y) => <Input type="datetime-local" min="2000-01-01T00:00" max="2100-12-31T23:59" {...a11y} {...register('dueDate')} />}
          </Field>
          <Field label="Remind at (optional)" error={errors.reminderAt?.message} hint={reminderHint}>
            {(a11y) => <Input type="datetime-local" disabled={!canSetReminder} {...a11y} {...register('reminderAt')} />}
          </Field>
          {task && (
            <Field label="Status" error={errors.status?.message}>
              {(a11y) => (
                <Select {...a11y} {...register('status')}>
                  {Object.entries(TASK_STATUS).map(([value, { label }]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}
          {isAdmin && (
            <Field label="Assigned to" error={errors.assignedMemberId?.message ?? members.error?.message}>
              {(a11y) => (
                <Select {...a11y} {...register('assignedMemberId')}>
                  {current ? (
                    <option value={current.id}>
                      {current.user.name}
                      {current.isActive ? '' : ' (deactivated)'}
                    </option>
                  ) : (
                    <option value="">Me</option>
                  )}
                  {otherMembers.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.user.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}
        </div>
        <Field label="Description (optional)" error={errors.description?.message}>
          {(a11y) => <Textarea rows={3} {...a11y} {...register('description')} />}
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          {onDelete && (
            <Button variant="ghost" className="mr-auto" onClick={onDelete}>
              Delete
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={save.isPending}>
            {task ? 'Save changes' : 'Add task'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
