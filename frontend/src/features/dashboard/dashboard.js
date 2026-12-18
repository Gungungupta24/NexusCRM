import { useQuery } from '@tanstack/react-query'
import { apiGet } from '../../lib/api.js'

// staleTime 0: ask the API on every visit. That is cheap, because the API answers from its
// Redis cache and throws that cache away whenever a lead or customer changes.
export function useDashboard(organizationId) {
  return useQuery({
    queryKey: ['organization', organizationId, 'dashboard'],
    queryFn: async () => (await apiGet(`/organizations/${organizationId}/analytics/dashboard`)).dashboard,
    staleTime: 0,
  })
}
