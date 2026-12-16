// The follow-up tasks of one customer or lead. Employees see only their own (API rule).
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { Pagination } from '../../components/listing.jsx'
import { Alert, Button, Card, Spinner } from '../../components/ui.jsx'
import { TaskDialog } from './TaskDialog.jsx'
import { TaskFormDialog } from './TaskFormDialog.jsx'
import { DueDate, TaskStatusBadge, ToggleDoneButton } from './TaskParts.jsx'
import { useTasks } from './tasks.js'

export function RelatedTasks({ organization, customer, lead, isAdmin, canAdd = true }) {
  const [page, setPage] = useState(1)
  const [adding, setAdding] = useState(false)
  const [openTaskId, setOpenTaskId] = useState(null)
  const { data, isPending, isError, error } = useTasks(organization.id, {
    ...(customer ? { customerId: customer.id } : { leadId: lead.id }),
    page,
    pageSize: 10,
  })

  return (
    <Card>
      <div className="flex items-center justify-between gap-4 border-b border-slate-100 p-5">
        <h2 className="font-semibold">{isAdmin ? 'Tasks' : 'Your tasks'}</h2>
        {canAdd && (
          <Button variant="secondary" size="sm" onClick={() => setAdding(true)}>
            <Plus aria-hidden="true" className="size-4" />
            Add task
          </Button>
        )}
      </div>
      {isPending ? (
        <Spinner label="Loading tasks" className="p-5" />
      ) : isError ? (
        <Alert className="m-5">{error.message}</Alert>
      ) : data.tasks.length === 0 ? (
        <p className="p-5 text-sm text-slate-500">No follow-up tasks yet.</p>
      ) : (
        <>
          <ul className="divide-y divide-slate-100">
            {data.tasks.map((task) => (
              <li key={task.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3 text-sm">
                <div className="min-w-0 flex-1 basis-52">
                  <button
                    type="button"
                    onClick={() => setOpenTaskId(task.id)}
                    className="block max-w-full truncate text-left font-medium text-slate-900 hover:text-indigo-700"
                  >
                    {task.title}
                  </button>
                  <p className="text-slate-500">
                    <DueDate task={task} />
                    {isAdmin && `, ${task.assignedMember.user.name}`}
                  </p>
                </div>
                <span className="flex shrink-0 items-center gap-3">
                  <TaskStatusBadge task={task} />
                  <ToggleDoneButton organizationId={organization.id} task={task} />
                </span>
              </li>
            ))}
          </ul>
          {data.meta.totalPages > 1 && <Pagination meta={data.meta} onPageChange={setPage} />}
        </>
      )}
      {adding && <TaskFormDialog organization={organization} isAdmin={isAdmin} customer={customer} lead={lead} onClose={() => setAdding(false)} />}
      {openTaskId && <TaskDialog organization={organization} isAdmin={isAdmin} taskId={openTaskId} onClose={() => setOpenTaskId(null)} />}
    </Card>
  )
}
