// One Axios instance for the whole app.
//
// - baseURL '/api/v1': the browser always talks to its own origin. In development Vite
//   proxies /api to Express; in production Vercel rewrites it. That keeps the HttpOnly
//   session cookie same-site, so the browser sends it automatically on every request.
// - Every failure becomes an ApiError with the backend's { code, message, details },
//   so components never have to dig through Axios internals.
import axios from 'axios'

export class ApiError extends Error {
  constructor({ status, code, message, details }) {
    super(message)
    this.name = 'ApiError'
    this.status = status // HTTP status, or 0 when the server could not be reached
    this.code = code // stable machine-readable code from the backend, e.g. 'INVITATION_USED'
    this.details = details // e.g. validation issues [{ path, message }]
  }
}

export const api = axios.create({
  baseURL: '/api/v1',
  withCredentials: true,
  timeout: 20_000,
})

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response) {
      const body = error.response.data?.error
      return Promise.reject(
        new ApiError({
          status: error.response.status,
          code: body?.code ?? 'HTTP_ERROR',
          message: body?.message ?? 'The request failed. Please try again.',
          details: body?.details,
        }),
      )
    }
    return Promise.reject(
      new ApiError({
        status: 0,
        code: 'NETWORK_ERROR',
        message: 'Could not reach the server. Check your connection and try again.',
      }),
    )
  },
)

// Helpers that return the `data` part of { success: true, data }.
export const apiGet = async (url, config) => (await api.get(url, config)).data.data
export const apiPost = async (url, body) => (await api.post(url, body)).data.data
export const apiPatch = async (url, body) => (await api.patch(url, body)).data.data
export const apiDelete = async (url) => (await api.delete(url)).data.data
// Paginated lists also need `meta` ({ page, pageSize, total, totalPages }).
export const apiList = async (url, params) => {
  const { data, meta } = (await api.get(url, { params })).data
  return { ...data, meta }
}
