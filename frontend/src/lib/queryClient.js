// TanStack Query keeps server data (session, organization, members...) in a cache.
// Components ask for data by key; after a change we "invalidate" a key and the
// affected screens refetch on their own.
import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'

export const sessionQueryKey = ['session']

// A 401 UNAUTHORIZED anywhere means the session cookie expired or was cleared.
// Marking the session as "logged out" makes RequireAuth redirect to the login page.
function handleUnauthorized(error) {
  if (error?.status === 401 && error.code === 'UNAUTHORIZED') {
    queryClient.setQueryData(sessionQueryKey, null)
  }
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: handleUnauthorized }),
  mutationCache: new MutationCache({ onError: handleUnauthorized }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // Retry only when retrying can help: network failures and server errors.
      // A 403/404 will not change by asking again.
      retry: (failureCount, error) => failureCount < 2 && (error?.status === 0 || error?.status >= 500),
    },
  },
})
