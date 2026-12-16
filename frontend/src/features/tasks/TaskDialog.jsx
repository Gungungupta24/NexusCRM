// Loads one task by id and opens it for editing. Admins can also delete it.
import { useState } from 'react'
import { toast } from 'sonner'
import { ConfirmDialog, Dialog } from '../../components/Dialog.jsx'
import { Alert, Spinner } from '../../components/ui.jsx'
import { TaskFormDialog } from './TaskFormDialog.jsx'
import { useDeleteTask, useTask } from './tasks.js'

export function TaskDialog({ organization, isAdmin, taskId, onClose }) {
  const { data: task, isPending, isError, error } = useTask(organization.id, taskId)
  const remove = useDeleteTask(organization.id, taskId)
  const [deleting, setDeleting] = useState(false)

  // The different keys make React build a new <dialog> when the content changes.
  if (isPending || isError) {
    return (
      <Dialog key="status" title="Task" onClose={onClose}>
        {isPending ? (
          <Spinner label="Loading task" />
        ) : (
          <Alert title={error.status === 404 ? 'Task not found' : "We couldn't load this task"}>
            {error.status === 404 ? 'It may have been deleted or assigned to someone else.' : error.message}
          </Alert>
        )}
      </Dialog>
    )
  }
  if (deleting) {
    return (
      <ConfirmDialog
        key="delete"
        title={`Delete “${task.title}”?`}
        confirmLabel="Delete task"
        variant="danger"
        mutation={remove}
        onClose={() => setDeleting(false)}
        onConfirm={() =>
          remove.mutate(undefined, {
            onSuccess: () => {
              toast.success('Task deleted')
              onClose()
            },
          })
        }
      >
        This can’t be undone. To keep the task in your records, set its status to Cancelled instead.
      </ConfirmDialog>
    )
  }
  return (
    <TaskFormDialog
      key="edit"
      organization={organization}
      isAdmin={isAdmin}
      task={task}
      onDelete={isAdmin ? () => setDeleting(true) : undefined}
      onClose={onClose}
    />
  )
}
