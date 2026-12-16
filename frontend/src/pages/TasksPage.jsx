// Follow-up tasks. Shows open tasks first, because those are the work to do. Employees see the
// tasks assigned to them (the API enforces this, the page only adapts).
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { FilterSelect, ListCard, SearchInput } from '../components/listing.jsx'
import { Button } from '../components/ui.jsx'
import { useCurrentOrganization } from '../features/organizations/organizations.js'
import { TaskDialog } from '../features/tasks/TaskDialog.jsx'
import { TaskFormDialog } from '../features/tasks/TaskFormDialog.jsx'
import { DueDate, TaskStatusBadge, ToggleDoneButton } from '../features/tasks/TaskParts.jsx'
import { TASK_STATUS, useTasks } from '../features/tasks/tasks.js'
import { useMembers } from '../features/team/team.js'
import { useListParams } from '../lib/useListParams.js'

// No filter in the URL means open tasks; "ALL" exists only here, not in the API.
const STATUS_OPTIONS = { OVERDUE: { label: 'Overdue' }, ...TASK_STATUS, ALL: { label: 'All tasks' } }

export function TasksPage() {
  const { organization, membership } = useCurrentOrganization()
  const isAdmin = membership.role === 'ADMIN'
  const { params, hasFilters, setFilter, setPage, clear } = useListParams(['search', 'status', 'assignedMemberId'])
  const query = useTasks(organization.id, { ...params, status: params.status === 'ALL' ? undefined : (params.status ?? 'OPEN') })
  const { data: members = [] } = useMembers(organization.id, { enabled: isAdmin })
  const [adding, setAdding] = useState(false)

  // The open task is in the URL, so notifications and emails can link to it.
  const [searchParams, setSearchParams] = useSearchParams()
  const openTaskId = searchParams.get('task')
  const setOpenTask = (taskId) =>
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current)
        if (taskId) next.set('task', taskId)
        else next.delete('task')
        return next
      },
      { replace: true },
    )

  const assigneeOptions = Object.fromEntries(
    members.map((member) => [member.id, { label: member.isActive ? member.user.name : `${member.user.name} (deactivated)` }]),
  )

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Tasks</h1>
          <p className="mt-1 text-sm text-slate-600">{isAdmin ? 'Follow-ups of your whole team.' : 'Follow-ups assigned to you.'}</p>
        </div>
        <Button onClick={() => setAdding(true)}>
          <Plus aria-hidden="true" className="size-4" />
          Add task
        </Button>
      </div>

      <div className="mt-6 mb-4 flex flex-wrap items-center gap-3">
        <SearchInput label="Search title" value={params.search} onChange={(value) => setFilter('search', value)} />
        <FilterSelect label="Status" allLabel="Open tasks" value={params.status} options={STATUS_OPTIONS} onChange={(value) => setFilter('status', value)} />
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
        rows={query.data?.tasks ?? []}
        setPage={setPage}
        headers={['Task', 'Due', 'Status', ...(isAdmin ? ['Assigned to'] : []), 'Action']}
        empty={
          <>
            <p className="font-medium">{hasFilters ? 'No tasks match these filters' : 'No open tasks'}</p>
            <p className="mt-1 text-sm text-slate-600">
              {hasFilters ? 'Try a different search or clear the filters.' : 'Add a task to plan your next follow-up.'}
            </p>
          </>
        }
        renderRow={(task) => (
          <tr key={task.id} className="hover:bg-slate-50">
            <td className="max-w-72 px-5 py-3">
              <button
                type="button"
                onClick={() => setOpenTask(task.id)}
                className="block max-w-full truncate text-left font-medium text-slate-900 hover:text-indigo-700"
              >
                {task.title}
              </button>
              <p className="truncate text-slate-500">{(task.customer ?? task.lead)?.name}</p>
            </td>
            <td className="px-5 py-3">
              <DueDate task={task} />
            </td>
            <td className="px-5 py-3">
              <TaskStatusBadge task={task} />
            </td>
            {isAdmin && <td className="px-5 py-3 whitespace-nowrap text-slate-600">{task.assignedMember.user.name}</td>}
            <td className="px-5 py-3">
              <ToggleDoneButton organizationId={organization.id} task={task} />
            </td>
          </tr>
        )}
      />

      {adding && <TaskFormDialog organization={organization} isAdmin={isAdmin} onClose={() => setAdding(false)} />}
      {openTaskId && (
        <TaskDialog key={openTaskId} organization={organization} isAdmin={isAdmin} taskId={openTaskId} onClose={() => setOpenTask(null)} />
      )}
    </>
  )
}
