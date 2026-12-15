// Lead list. Admins see every lead and can add and filter by assignee; employees see the
// leads assigned to them (the API enforces this, the page only adapts).
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { FilterSelect, ListCard, SearchInput } from '../components/listing.jsx'
import { Badge, Button } from '../components/ui.jsx'
import { LeadFormDialog } from '../features/leads/LeadFormDialog.jsx'
import { LEAD_PRIORITY, LEAD_SOURCE, LEAD_STATUS, useLeads } from '../features/leads/leads.js'
import { useCurrentOrganization } from '../features/organizations/organizations.js'
import { useMembers } from '../features/team/team.js'
import { autoAssignsLeads, formatDate } from '../lib/format.js'
import { useListParams } from '../lib/useListParams.js'

export function LeadsPage() {
  const { organization, membership } = useCurrentOrganization()
  const isAdmin = membership.role === 'ADMIN'
  const { params, hasFilters, setFilter, setPage, clear } = useListParams(['search', 'status', 'priority', 'source', 'assignedMemberId'])
  const query = useLeads(organization.id, params)
  const { data: members = [] } = useMembers(organization.id, { enabled: isAdmin })
  const [adding, setAdding] = useState(false)
  const navigate = useNavigate()

  const assigneeOptions = {
    unassigned: { label: 'Unassigned' },
    ...Object.fromEntries(members.map((m) => [m.id, { label: m.isActive ? m.user.name : `${m.user.name} (deactivated)` }])),
  }

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Leads</h1>
          <p className="mt-1 text-sm text-slate-600">
            {isAdmin ? 'People and companies interested in what you sell.' : 'Potential customers assigned to you.'}
          </p>
        </div>
        {isAdmin && (
          <Button onClick={() => setAdding(true)}>
            <Plus aria-hidden="true" className="size-4" />
            Add lead
          </Button>
        )}
      </div>

      <div className="mt-6 mb-4 flex flex-wrap items-center gap-3">
        <SearchInput label="Search name, email, phone or company" value={params.search} onChange={(value) => setFilter('search', value)} />
        <FilterSelect label="Status" allLabel="All statuses" value={params.status} options={LEAD_STATUS} onChange={(value) => setFilter('status', value)} />
        <FilterSelect label="Priority" allLabel="All priorities" value={params.priority} options={LEAD_PRIORITY} onChange={(value) => setFilter('priority', value)} />
        <FilterSelect label="Source" allLabel="All sources" value={params.source} options={LEAD_SOURCE} onChange={(value) => setFilter('source', value)} />
        {isAdmin && (
          <FilterSelect label="Assigned to" allLabel="Everyone" value={params.assignedMemberId} options={assigneeOptions} onChange={(value) => setFilter('assignedMemberId', value)} />
        )}
        {hasFilters && (
          <Button variant="ghost" onClick={clear}>
            Clear filters
          </Button>
        )}
      </div>

      <ListCard
        query={query}
        rows={query.data?.leads ?? []}
        setPage={setPage}
        headers={['Lead', 'Status', 'Priority', 'Source', ...(isAdmin ? ['Assigned to'] : []), 'Added']}
        empty={
          <>
            <p className="font-medium">{hasFilters ? 'No leads match these filters' : 'No leads yet'}</p>
            <p className="mt-1 text-sm text-slate-600">
              {hasFilters
                ? 'Try a different search or clear the filters.'
                : isAdmin
                  ? 'Add your first lead to start tracking it.'
                  : 'Leads appear here when an admin assigns them to you.'}
            </p>
          </>
        }
        renderRow={(lead) => (
          <tr key={lead.id} className="hover:bg-slate-50">
            <td className="max-w-72 px-5 py-3">
              <Link to={`/app/${organization.id}/leads/${lead.id}`} className="block truncate font-medium text-slate-900 hover:text-indigo-700">
                {lead.name}
              </Link>
              <p className="truncate text-slate-500">{lead.companyName}</p>
            </td>
            <td className="px-5 py-3">
              <Badge tone={LEAD_STATUS[lead.status].tone}>{LEAD_STATUS[lead.status].label}</Badge>
            </td>
            <td className="px-5 py-3">
              <Badge tone={LEAD_PRIORITY[lead.priority].tone}>{LEAD_PRIORITY[lead.priority].label}</Badge>
            </td>
            <td className="px-5 py-3 whitespace-nowrap text-slate-600">{LEAD_SOURCE[lead.source].label}</td>
            {isAdmin && (
              <td className="px-5 py-3 whitespace-nowrap text-slate-600">
                {lead.assignedMember?.user.name ?? <span className="text-slate-500">Unassigned</span>}
              </td>
            )}
            <td className="px-5 py-3 whitespace-nowrap text-slate-600">{formatDate(lead.createdAt)}</td>
          </tr>
        )}
      />

      {adding && (
        <LeadFormDialog
          organizationId={organization.id}
          autoAssign={autoAssignsLeads(organization)}
          onClose={() => setAdding(false)}
          onSaved={(lead) => navigate(`/app/${organization.id}/leads/${lead.id}`)}
        />
      )}
    </>
  )
}
