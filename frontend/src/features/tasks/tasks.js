// Task data hooks, status labels and form schema.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { apiDelete, apiGet, apiList, apiPatch, apiPost } from '../../lib/api.js'
import { optionalText } from '../customers/customers.js'

export const TASK_STATUS = {
  PENDING: { label: 'Pending', tone: 'indigo', open: true },
  IN_PROGRESS: { label: 'In progress', tone: 'amber', open: true },
  COMPLETED: { label: 'Completed', tone: 'green', open: false },
  CANCELLED: { label: 'Cancelled', tone: 'neutral', open: false },
}

// dueDate and reminderAt hold the text of a datetime-local input (local time).
export const taskSchema = z
  .object({
    title: z.string().trim().min(1, 'Title is required').max(200, 'Title is too long'),
    description: optionalText(5000),
    dueDate: z.string().min(1, 'Choose a date and time'),
    reminderAt: z.string(),
    customerId: z.string().optional(), // only while creating
    status: z.enum(Object.keys(TASK_STATUS)).optional(), // only while editing
    assignedMemberId: z.string().optional(), // only admins ('' = themselves)
  })
  // Same format, so comparing the texts compares the times.
  .refine((value) => !value.reminderAt || value.reminderAt <= value.dueDate, {
    path: ['reminderAt'],
    message: 'Choose a time before the due date',
  })

export const isOverdue = (task) => TASK_STATUS[task.status].open && new Date(task.dueDate) < new Date()

const baseUrl = (organizationId) => `/organizations/${organizationId}/tasks`
const tasksKey = (organizationId) => ['organization', organizationId, 'tasks']
const listKey = (organizationId) => [...tasksKey(organizationId), 'list']

export function useTasks(organizationId, params) {
  return useQuery({
    queryKey: [...listKey(organizationId), params],
    queryFn: () => apiList(baseUrl(organizationId), params),
    placeholderData: keepPreviousData,
  })
}

export function useTask(organizationId, taskId) {
  return useQuery({
    queryKey: [...tasksKey(organizationId), 'detail', taskId],
    queryFn: async () => (await apiGet(`${baseUrl(organizationId)}/${taskId}`)).task,
    staleTime: 0, // a form must not start from old values
    gcTime: 0,
    refetchOnWindowFocus: false, // and must not change while it is being edited
  })
}

// Creates without a taskId, updates with one.
export function useSaveTask(organizationId, taskId) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (values) =>
      (taskId
        ? await apiPatch(`${baseUrl(organizationId)}/${taskId}`, values)
        : await apiPost(baseUrl(organizationId), values)
      ).task,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: listKey(organizationId) }),
  })
}

export function useDeleteTask(organizationId, taskId) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => apiDelete(`${baseUrl(organizationId)}/${taskId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: listKey(organizationId) }),
  })
}
