// Small pieces shared by the tasks page and the task list of a customer or lead.
import { Check, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import { Badge, Button } from '../../components/ui.jsx'
import { formatDateTime } from '../../lib/format.js'
import { isOverdue, TASK_STATUS, useSaveTask } from './tasks.js'

export function TaskStatusBadge({ task }) {
  return <Badge tone={TASK_STATUS[task.status].tone}>{TASK_STATUS[task.status].label}</Badge>
}

export function DueDate({ task }) {
  const overdue = isOverdue(task)
  return (
    <span className={`whitespace-nowrap ${overdue ? 'font-medium text-red-700' : 'text-slate-600'}`}>
      {formatDateTime(task.dueDate)}
      {overdue && ' (overdue)'}
    </span>
  )
}

// One click to finish a task, or to bring back a closed one.
export function ToggleDoneButton({ organizationId, task }) {
  const save = useSaveTask(organizationId, task.id)
  const open = TASK_STATUS[task.status].open
  const Icon = open ? Check : RotateCcw
  const label = open ? 'Complete' : 'Reopen'
  // mutateAsync, because a completed task leaves the list and takes this button (and the
  // callbacks of mutate()) with it.
  const toggle = async () => {
    try {
      await save.mutateAsync({ status: open ? 'COMPLETED' : 'PENDING' })
      toast.success(open ? 'Task completed' : 'Task reopened')
    } catch (error) {
      toast.error(error.message)
    }
  }
  return (
    <Button variant="secondary" size="sm" loading={save.isPending} aria-label={`${label}: ${task.title}`} onClick={toggle}>
      {!save.isPending && <Icon aria-hidden="true" className="size-4" />}
      {label}
    </Button>
  )
}
