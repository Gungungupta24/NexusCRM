// The API sends UTC ISO timestamps; these show them in the user's local time zone.
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
const dateTimeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export const formatDate = (iso) => (iso ? dateFormat.format(new Date(iso)) : '')
export const formatDateTime = (iso) => (iso ? dateTimeFormat.format(new Date(iso)) : '')

// For calendar days ("2026-12-31"). new Date() reads them as midnight UTC, so they must be
// shown in UTC as well: in local time they could become the day before.
const dayFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' })
export const formatDay = (day) => (day ? dayFormat.format(new Date(day)) : '')

// Today in the user's own time zone, as "YYYY-MM-DD" (the Swedish locale uses that format).
export const today = () => new Date().toLocaleDateString('sv-SE')

// <input type="datetime-local"> works with the user's local time, without a time zone
// ("2026-12-31T18:30"); the API works with UTC. These two convert between them.
export function toLocalInput(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  const pad = (number) => String(number).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}
export const fromLocalInput = (value) => (value ? new Date(value).toISOString() : null)

export function initials(name = '') {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts.at(-1)[0] : '')).toUpperCase() || '?'
}

// Display only: the backend re-checks Pro access on every request that needs it.
export function hasProAccess(subscription) {
  return (
    subscription?.plan === 'PRO' &&
    Boolean(subscription.expiresAt) &&
    new Date(subscription.expiresAt) > new Date()
  )
}

export const autoAssignsLeads = (organization) =>
  organization.autoAllocationEnabled && hasProAccess(organization.subscription)

// Accept only same-app paths after login (blocks open redirects like ?next=//evil.example).
export function safeNextPath(next, fallback = '/app') {
  if (typeof next !== 'string' || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) {
    return fallback
  }
  return next
}

export const roleLabel = (role) => (role === 'ADMIN' ? 'Admin' : 'Employee')

// Keeps ?next= (and ?email=) when switching between login and register.
export function authLink(path, params) {
  const kept = new URLSearchParams()
  for (const key of ['next', 'email']) {
    if (params.get(key)) kept.set(key, params.get(key))
  }
  const query = kept.toString()
  return query ? `${path}?${query}` : path
}
