// Data hooks for the Employees page: members and invitations (admin-only API).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { apiGet, apiPatch, apiPost } from '../../lib/api.js'
import { sessionQueryKey } from '../../lib/queryClient.js'
import { email } from '../auth/schemas.js'
import { organizationQueryKey } from '../organizations/organizations.js'

export const invitationSchema = z.object({
  email,
  role: z.enum(['EMPLOYEE', 'ADMIN']),
})

const membersKey = (organizationId) => ['organization', organizationId, 'members']
const invitationsKey = (organizationId) => ['organization', organizationId, 'invitations']

// Admin-only API: pass { enabled: false } on pages that employees can open too.
export function useMembers(organizationId, { enabled = true } = {}) {
  return useQuery({
    enabled,
    queryKey: membersKey(organizationId),
    queryFn: async () => (await apiGet(`/organizations/${organizationId}/members`)).members,
  })
}

export function useSetMemberActive(organizationId) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ memberId, isActive }) =>
      apiPatch(`/organizations/${organizationId}/members/${memberId}`, { isActive }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: membersKey(organizationId) })
      // activeMemberCount on the dashboard changes too.
      queryClient.invalidateQueries({ queryKey: organizationQueryKey(organizationId), exact: true })
    },
  })
}

export function usePendingInvitations(organizationId) {
  return useQuery({
    queryKey: invitationsKey(organizationId),
    queryFn: async () => (await apiGet(`/organizations/${organizationId}/invitations`)).invitations,
  })
}

export function useCreateInvitation(organizationId) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (values) => apiPost(`/organizations/${organizationId}/invitations`, values),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: invitationsKey(organizationId) }),
  })
}

export function useRevokeInvitation(organizationId) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (invitationId) => apiPost(`/organizations/${organizationId}/invitations/${invitationId}/revoke`),
    onSettled: () => queryClient.invalidateQueries({ queryKey: invitationsKey(organizationId) }),
  })
}

// ── Invitee side ──

export const invitationPreviewKey = (token) => ['invitation', token]

export function useInvitationPreview(token) {
  return useQuery({
    queryKey: invitationPreviewKey(token),
    queryFn: async () => (await apiGet(`/invitations/${encodeURIComponent(token)}`)).invitation,
    retry: false,
  })
}

export function useAcceptInvitation(token) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => apiPost(`/invitations/${encodeURIComponent(token)}/accept`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: sessionQueryKey }),
  })
}

export const inviteLink = (token) => `${window.location.origin}/invite/${token}`
