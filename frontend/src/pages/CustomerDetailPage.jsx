// One customer: contact details, edit, archive (admin), deals, tasks and the interaction history.
import { zodResolver } from '@hookform/resolvers/zod'
import { Archive, Pencil } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { z } from 'zod'
import { ConfirmDialog } from '../components/Dialog.jsx'
import { BackLink, DetailList, DetailLoading, Pagination } from '../components/listing.jsx'
import { Alert, Badge, Button, Card, Field, Spinner, Textarea } from '../components/ui.jsx'
import { CustomerFormDialog } from '../features/customers/CustomerFormDialog.jsx'
import { CUSTOMER_STATUS, useAddNote, useArchiveCustomer, useCustomer, useCustomerNotes } from '../features/customers/customers.js'
import { CustomerDeals } from '../features/deals/CustomerDeals.jsx'
import { useCurrentOrganization } from '../features/organizations/organizations.js'
import { RelatedTasks } from '../features/tasks/RelatedTasks.jsx'
import { applyServerErrors, formErrorMessage } from '../lib/forms.js'
import { formatDate, formatDateTime } from '../lib/format.js'

const noteSchema = z.object({
  body: z.string().trim().min(1, 'Write a note first').max(5000, 'Use at most 5000 characters'),
})

function NotesCard({ organizationId, customerId }) {
  const [page, setPage] = useState(1)
  const notes = useCustomerNotes(organizationId, customerId, page)
  const addNote = useAddNote(organizationId, customerId)
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm({ resolver: zodResolver(noteSchema), defaultValues: { body: '' } })

  const onSubmit = (values) =>
    addNote.mutate(values, {
      onSuccess: () => {
        reset()
        setPage(1) // the newest note is on the first page
      },
      onError: (error) => applyServerErrors(error, setError),
    })
  const formError = formErrorMessage(addNote.error)

  return (
    <Card>
      <div className="p-5">
        <h2 className="font-semibold">Interaction history</h2>
        <form noValidate onSubmit={handleSubmit(onSubmit)} className="mt-4 space-y-3">
          {formError && <Alert>{formError}</Alert>}
          <Field label="Add a note" error={errors.body?.message}>
            {(a11y) => <Textarea rows={3} placeholder="Called, asked for a proposal by Friday" {...a11y} {...register('body')} />}
          </Field>
          <Button type="submit" size="sm" loading={addNote.isPending}>
            Save note
          </Button>
        </form>
      </div>
      <div className="border-t border-slate-100">
        {notes.isPending ? (
          <Spinner label="Loading notes" className="p-5" />
        ) : notes.isError ? (
          <Alert className="m-5">{notes.error.message}</Alert>
        ) : notes.data.notes.length === 0 ? (
          <p className="p-5 text-sm text-slate-500">No notes yet. Record calls, meetings and agreements here.</p>
        ) : (
          <>
            <ul className="divide-y divide-slate-100">
              {notes.data.notes.map((note) => (
                <li key={note.id} className="px-5 py-4 text-sm">
                  <p className="text-slate-500">
                    <span className="font-medium text-slate-900">{note.author.user.name}</span>, {formatDateTime(note.createdAt)}
                  </p>
                  <p className="mt-1 break-words whitespace-pre-line text-slate-700">{note.body}</p>
                </li>
              ))}
            </ul>
            {notes.data.meta.totalPages > 1 && <Pagination meta={notes.data.meta} onPageChange={setPage} />}
          </>
        )}
      </div>
    </Card>
  )
}

export function CustomerDetailPage() {
  const { organization, membership } = useCurrentOrganization()
  const { customerId } = useParams()
  const { data: customer, isPending, isError, error } = useCustomer(organization.id, customerId)
  const archive = useArchiveCustomer(organization.id, customerId)
  const [dialog, setDialog] = useState(null) // 'edit' | 'archive'
  const navigate = useNavigate()
  const listPath = `/app/${organization.id}/customers`
  const closeDialog = () => setDialog(null)

  if (isPending) return <DetailLoading />
  if (isError) {
    return (
      <div className="space-y-4">
        <BackLink to={listPath}>Customers</BackLink>
        <Alert title={error.status === 404 ? 'Customer not found' : "We couldn't load this customer"}>
          {error.status === 404 ? 'It may have been archived, or you may not have access to it.' : error.message}
        </Alert>
      </div>
    )
  }

  const status = CUSTOMER_STATUS[customer.status]
  return (
    <>
      <BackLink to={listPath}>Customers</BackLink>
      <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight break-words">{customer.name}</h1>
          <Badge tone={status.tone} className="mt-2">
            {status.label}
          </Badge>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => setDialog('edit')}>
            <Pencil aria-hidden="true" className="size-4" />
            Edit
          </Button>
          {membership.role === 'ADMIN' && (
            <Button variant="secondary" onClick={() => setDialog('archive')}>
              <Archive aria-hidden="true" className="size-4" />
              Archive
            </Button>
          )}
        </div>
      </div>

      <div className="mt-6 space-y-6">
        <Card className="p-5">
          <DetailList
            items={[
              ['Email', customer.email],
              ['Phone', customer.phone],
              ['Company', customer.companyName],
              ['Address', customer.address],
              ['Summary', customer.notes],
              ['Added', `${formatDate(customer.createdAt)} by ${customer.createdBy.user.name}`],
            ]}
          />
        </Card>
        {/* key: switching to another customer starts with a fresh form and page 1 */}
        <CustomerDeals key={`deals-${customer.id}`} organizationId={organization.id} customer={customer} isAdmin={membership.role === 'ADMIN'} />
        <RelatedTasks key={`tasks-${customer.id}`} organization={organization} customer={customer} isAdmin={membership.role === 'ADMIN'} />
        <NotesCard key={customer.id} organizationId={organization.id} customerId={customer.id} />
      </div>

      {dialog === 'edit' && <CustomerFormDialog organizationId={organization.id} customer={customer} onClose={closeDialog} />}
      {dialog === 'archive' && (
        <ConfirmDialog
          title={`Archive ${customer.name}?`}
          confirmLabel="Archive customer"
          variant="danger"
          mutation={archive}
          onClose={closeDialog}
          onConfirm={() =>
            archive.mutate(undefined, {
              onSuccess: (result) => {
                const tasks = result.cancelledTasks
                toast.success(`${customer.name} archived${tasks ? `, ${tasks} open ${tasks === 1 ? 'task' : 'tasks'} cancelled` : ''}`)
                navigate(listPath, { replace: true })
              },
            })
          }
        >
          The customer disappears from your lists and can’t be restored from the app. Its open tasks are cancelled. Notes, closed deals and finished tasks are kept.
        </ConfirmDialog>
      )}
    </>
  )
}
