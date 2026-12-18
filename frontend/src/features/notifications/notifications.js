import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiList, apiPatch } from '../../lib/api.js'

// Polling: ask again every minute. Simple and good enough for reminders; TanStack pauses it
// while the browser tab is in the background.
const POLL_MS = 60_000

const baseUrl = (organizationId) => `/organizations/${organizationId}/notifications`
const notificationsKey = (organizationId) => ['organization', organizationId, 'notifications']

// The newest `limit` notifications and the number of unread ones.
export function useNotifications(organizationId, limit) {
  return useQuery({
    queryKey: [...notificationsKey(organizationId), limit],
    queryFn: () => apiList(baseUrl(organizationId), { page: 1, pageSize: limit }),
    placeholderData: keepPreviousData,
    refetchInterval: POLL_MS,
  })
}

// Marks one notification as read, or all of them without an id.
export function useMarkRead(organizationId) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id) => apiPatch(`${baseUrl(organizationId)}/${id ? `${id}/read` : 'read-all'}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: notificationsKey(organizationId) }),
  })
}

// Where a notification leads to, or null if there is nothing to open.
export function notificationPath(organizationId, { relatedEntityType, relatedEntityId }) {
  if (relatedEntityType === 'LEAD') return `/app/${organizationId}/leads/${relatedEntityId}`
  if (relatedEntityType === 'TASK') return `/app/${organizationId}/tasks?task=${relatedEntityId}`
  if (relatedEntityType === 'PAYMENT' || relatedEntityType === 'SUBSCRIPTION') return `/app/${organizationId}/billing`
  return null
}
