// One lead: details, status, assignment (admin), tasks, conversion to a customer, archive (admin).
import { Archive, Pencil, UserCheck } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { ConfirmDialog } from '../components/Dialog.jsx'
import { BackLink, DetailList, DetailLoading } from '../components/listing.jsx'
import { Alert, Badge, Button, Card, Field, Select, Spinner } from '../components/ui.jsx'
import { LeadFormDialog } from '../features/leads/LeadFormDialog.jsx'
import {
  LEAD_PRIORITY,
  LEAD_SOURCE,
  LEAD_STATUS,
  useArchiveLead,
  useAssignLead,
  useAutoAssignLead,
  useConvertLead,
  useLead,
  useSaveLead,
} from '../features/leads/leads.js'
import { useCurrentOrganization } from '../features/organizations/organizations.js'
import { RelatedTasks } from '../features/tasks/RelatedTasks.jsx'
import { useMembers } from '../features/team/team.js'
import { autoAssignsLeads, formatDate, formatDateTime } from '../lib/format.js'

const showError = (error) => toast.error(error.message)

function StatusField({ organizationId, lead }) {
  const save = useSaveLead(organizationId, lead.id)
  return (
    <Field label="Status">
      {(a11y) => (
        <Select
          {...a11y}
          // While saving, show the chosen value; if it fails, the real one comes back.
          value={save.isPending ? save.variables.status : lead.status}
          disabled={save.isPending}
          onChange={(event) =>
            save.mutate({ status: event.target.value }, { onSuccess: () => toast.success('Status updated'), onError: showError })
          }
        >
          {Object.entries(LEAD_STATUS)
            .filter(([value]) => value !== 'CONVERTED') // only the convert action sets it
            .map(([value, { label }]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
        </Select>
      )}
    </Field>
  )
}

function AssigneeField({ organizationId, lead }) {
  const { data: members, error } = useMembers(organizationId)
  const assign = useAssignLead(organizationId, lead.id)
  const currentId = lead.assignedMember?.id ?? ''
  const active = members?.filter((member) => member.isActive) ?? []
  // The current assignee may be deactivated (or the list still loading): keep them visible.
  const currentMissing = currentId && !active.some((member) => member.id === currentId)

  return (
    <Field label="Assigned to" error={error?.message}>
      {(a11y) => (
        <Select
          {...a11y}
          value={assign.isPending ? (assign.variables ?? '') : currentId}
          disabled={assign.isPending || !members}
          onChange={(event) =>
            assign.mutate(event.target.value || null, {
              onSuccess: (updated) => toast.success(updated.assignedMember ? `Assigned to ${updated.assignedMember.user.name}` : 'Lead unassigned'),
              onError: showError,
            })
          }
        >
          <option value="">Nobody</option>
          {currentMissing && (
            <option value={currentId} disabled>
              {lead.assignedMember.user.name}
              {lead.assignedMember.isActive ? '' : ' (deactivated)'}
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

const ALLOCATION_PROBLEM = {
  NO_ELIGIBLE_EMPLOYEE: 'There was no active employee to assign this lead to.',
  FAILED: 'Automatic assignment failed.',
}

// Progress, problems and (re)start of automatic assignment for an unassigned lead.
function AutoAssign({ organization, lead }) {
  const start = useAutoAssignLead(organization.id, lead.id)
  if (lead.assignedMember || lead.status === 'LOST') return null
  if (lead.allocationStatus === 'PENDING') {
    return <Spinner label="Assigning automatically. You can also pick someone yourself." className="items-start" />
  }
  const problem = ALLOCATION_PROBLEM[lead.allocationStatus]
  const available = autoAssignsLeads(organization)
  if (!problem && !available) return null
  return (
    <div className="space-y-2">
      {problem && <p className="text-sm text-amber-800">{problem}</p>}
      {available && (
        <Button variant="secondary" size="sm" loading={start.isPending} onClick={() => start.mutate(undefined, { onError: showError })}>
          {problem ? 'Try again' : 'Assign automatically'}
        </Button>
      )}
    </div>
  )
}

export function LeadDetailPage() {
  const { organization, membership } = useCurrentOrganization()
  const { leadId } = useParams()
  const { data: lead, isPending, isError, error } = useLead(organization.id, leadId)
  const convert = useConvertLead(organization.id, leadId)
  const archive = useArchiveLead(organization.id, leadId)
  const [dialog, setDialog] = useState(null) // 'edit' | 'convert' | 'archive'
  const navigate = useNavigate()
  const basePath = `/app/${organization.id}`
  const isAdmin = membership.role === 'ADMIN'
  const closeDialog = () => setDialog(null)

  if (isPending) return <DetailLoading />
  if (isError) {
    return (
      <div className="space-y-4">
        <BackLink to={`${basePath}/leads`}>Leads</BackLink>
        <Alert title={error.status === 404 ? 'Lead not found' : "We couldn't load this lead"}>
          {error.status === 404 ? 'It may have been archived or assigned to someone else.' : error.message}
        </Alert>
      </div>
    )
  }

  const converted = lead.status === 'CONVERTED'
  const customer = lead.convertedCustomer

  return (
    <>
      <BackLink to={`${basePath}/leads`}>Leads</BackLink>
      <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight break-words">{lead.name}</h1>
          <div className="mt-2 flex gap-2">
            <Badge tone={LEAD_STATUS[lead.status].tone}>{LEAD_STATUS[lead.status].label}</Badge>
            <Badge tone={LEAD_PRIORITY[lead.priority].tone}>{LEAD_PRIORITY[lead.priority].label} priority</Badge>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {isAdmin && (
            <Button variant="secondary" onClick={() => setDialog('archive')}>
              <Archive aria-hidden="true" className="size-4" />
              Archive
            </Button>
          )}
          {isAdmin && !converted && (
            <Button variant="secondary" onClick={() => setDialog('edit')}>
              <Pencil aria-hidden="true" className="size-4" />
              Edit
            </Button>
          )}
          {!converted && lead.status !== 'LOST' && (
            <Button onClick={() => setDialog('convert')}>
              <UserCheck aria-hidden="true" className="size-4" />
              Convert to customer
            </Button>
          )}
        </div>
      </div>

      {converted && (
        <Alert tone="success" title={`Converted on ${formatDate(lead.convertedAt)}`} className="mt-6">
          {customer && !customer.archivedAt ? (
            <Link to={`${basePath}/customers/${customer.id}`} className="font-medium underline">
              Open customer {customer.name}
            </Link>
          ) : (
            'The customer has been archived since.'
          )}
        </Alert>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_18rem] lg:items-start">
        <div className="min-w-0 space-y-6">
          <Card className="p-5">
            <DetailList
              items={[
                ['Email', lead.email],
                ['Phone', lead.phone],
                ['Company', lead.companyName],
                ['Source', LEAD_SOURCE[lead.source].label],
                ['Interested in', lead.description],
                ['Added', `${formatDateTime(lead.createdAt)} by ${lead.createdBy.user.name}`],
                ...(converted || !isAdmin ? [['Assigned to', lead.assignedMember?.user.name]] : []),
              ]}
            />
          </Card>
          <RelatedTasks key={lead.id} organization={organization} lead={lead} isAdmin={isAdmin} canAdd={!converted} />
        </div>
        {!converted && (
          <Card className="space-y-4 p-5">
            <StatusField organizationId={organization.id} lead={lead} />
            {isAdmin && <AssigneeField organizationId={organization.id} lead={lead} />}
            {isAdmin && <AutoAssign organization={organization} lead={lead} />}
          </Card>
        )}
      </div>

      {dialog === 'edit' && <LeadFormDialog organizationId={organization.id} lead={lead} onClose={closeDialog} />}
      {dialog === 'convert' && (
        <ConfirmDialog
          title={`Convert ${lead.name} to a customer?`}
          confirmLabel="Convert"
          mutation={convert}
          onClose={closeDialog}
          onConfirm={() =>
            convert.mutate(undefined, {
              onSuccess: (result) => {
                toast.success(`${result.customer.name} is now a customer`)
                navigate(`${basePath}/customers/${result.customer.id}`)
              },
            })
          }
        >
          This creates a customer with the lead’s contact details. Afterwards the lead can no longer be changed.
        </ConfirmDialog>
      )}
      {dialog === 'archive' && (
        <ConfirmDialog
          title={`Archive ${lead.name}?`}
          confirmLabel="Archive lead"
          variant="danger"
          mutation={archive}
          onClose={closeDialog}
          onConfirm={() =>
            archive.mutate(undefined, {
              onSuccess: (result) => {
                const tasks = result.cancelledTasks
                toast.success(`${lead.name} archived${tasks ? `, ${tasks} open ${tasks === 1 ? 'task' : 'tasks'} cancelled` : ''}`)
                navigate(`${basePath}/leads`, { replace: true })
              },
            })
          }
        >
          The lead disappears from your lists and can’t be restored from the app. Its open tasks are cancelled.
        </ConfirmDialog>
      )}
    </>
  )
}
