import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { useOutletContext } from 'react-router'
import { apiGet, apiPatch, apiPost } from '../../lib/api.js'
import { sessionQueryKey } from '../../lib/queryClient.js'

export const organizationSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(120, 'Name is too long'),
  description: z.string().trim().max(1000, 'Description is too long'),
})

export const organizationQueryKey = (organizationId) => ['organization', organizationId]

// GET /organizations/:id -> { organization (+subscription, activeMemberCount), membership }.
// The backend answers 404 for non-members and 403 MEMBERSHIP_INACTIVE for deactivated ones.
export function useOrganization(organizationId) {
  return useQuery({
    queryKey: organizationQueryKey(organizationId),
    queryFn: () => apiGet(`/organizations/${organizationId}`),
  })
}

export function useCreateOrganization() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (values) => apiPost('/organizations', values),
    // The new membership must appear in the session's organization list.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: sessionQueryKey }),
  })
}

export function useUpdateOrganization(organizationId) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (changes) => (await apiPatch(`/organizations/${organizationId}`, changes)).organization,
    // exact: the key is also the prefix of this organization's leads, customers, ...
    onSuccess: () => queryClient.invalidateQueries({ queryKey: organizationQueryKey(organizationId), exact: true }),
  })
}

const LAST_ORGANIZATION_KEY = 'nexus:lastOrganizationId'

// Remembers which organization was open last (a convenience, not a security decision:
// the backend still verifies membership on every request).
export const rememberOrganization = (organizationId) => {
  try {
    localStorage.setItem(LAST_ORGANIZATION_KEY, organizationId)
  } catch {
    // storage disabled: nothing to remember
  }
}

export const lastOrganizationId = () => {
  try {
    return localStorage.getItem(LAST_ORGANIZATION_KEY)
  } catch {
    return null
  }
}

// Inside /app/:organizationId, OrganizationLayout passes { organization, membership }
// to every page through the router's outlet context.
export const useCurrentOrganization = () => useOutletContext()
