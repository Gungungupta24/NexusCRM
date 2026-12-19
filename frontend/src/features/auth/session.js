import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { apiGet, apiPost } from '../../lib/api.js'
import { sessionQueryKey } from '../../lib/queryClient.js'

// The cookie is HttpOnly, so JavaScript cannot "look at" it. The only way to know whether
// we are logged in is to ask the server: GET /auth/me. A 401 simply means "logged out".
async function fetchSession() {
  try {
    return await apiGet('/auth/me') // { user, memberships }
  } catch (error) {
    if (error.status === 401) return null
    throw error
  }
}

export function useSession() {
  return useQuery({ queryKey: sessionQueryKey, queryFn: fetchSession, staleTime: 5 * 60_000 })
}

// Login and register both set the cookie. We then refetch the session (which also loads the
// memberships); the public-only route guard sees the user and redirects onwards.
function useAuthMutation(path) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (values) => apiPost(path, values),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: sessionQueryKey }),
  })
}

export const useLogin = () => useAuthMutation('/auth/login')
export const useRegister = () => useAuthMutation('/auth/register')

// Always answers the same (202), whether or not the account exists.
export const useRequestPasswordReset = () =>
  useMutation({ mutationFn: (values) => apiPost('/auth/password-reset/request', values) })

// Sets a new session cookie: the browser may have held another user's data, so drop it all.
export function useResetPassword() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (values) => apiPost('/auth/password-reset/confirm', values),
    onSuccess: () => {
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== sessionQueryKey[0] })
      return queryClient.invalidateQueries({ queryKey: sessionQueryKey })
    },
  })
}

// `redirectTo`: where to go afterwards (e.g. back to an invite link as a different user).
export function useLogout({ redirectTo = '/login' } = {}) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  return useMutation({
    mutationFn: () => apiPost('/auth/logout'),
    onSettled: () => {
      // Drop every cached response of the previous user, then mark the session as empty.
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== sessionQueryKey[0] })
      queryClient.setQueryData(sessionQueryKey, null)
      navigate(redirectTo, { replace: true })
    },
  })
}
