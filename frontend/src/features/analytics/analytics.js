import { useQuery } from '@tanstack/react-query'
import { apiGet } from '../../lib/api.js'
import { DEAL_STAGE } from '../deals/deals.js'
import { LEAD_SOURCE, LEAD_STATUS } from '../leads/leads.js'

// The browser's time zone decides where a month starts (e.g. Asia/Kolkata).
const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

// Pro only: the caller passes enabled=false on Free, so no request ends in 403.
export function useSalesAnalytics(organizationId, enabled) {
  const zone = timeZone()
  return useQuery({
    queryKey: ['organization', organizationId, 'analytics', 'sales', zone],
    queryFn: async () => (await apiGet(`/organizations/${organizationId}/analytics/sales`, { params: { timeZone: zone } })).sales,
    enabled,
    staleTime: 0, // cheap: the API answers from Redis and refreshes after every change
  })
}

export function useEmployeeAnalytics(organizationId, enabled) {
  return useQuery({
    queryKey: ['organization', organizationId, 'analytics', 'employees'],
    queryFn: async () => (await apiGet(`/organizations/${organizationId}/analytics/employees`)).employees.employees,
    enabled,
    staleTime: 0,
  })
}

export const formatPercent = (value) => (value === null || value === undefined ? '–' : `${value}%`)

// "2026-03" -> "Mar 26" (axis) / "March 2026" (tooltip, table). Built in UTC: it is a label,
// not a moment, so the browser must not shift it into the previous month.
const monthDate = (month) => new Date(`${month}-01T00:00:00Z`)
const shortMonth = new Intl.DateTimeFormat(undefined, { month: 'short', year: '2-digit', timeZone: 'UTC' })
const longMonth = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })
export const formatMonthShort = (month) => shortMonth.format(monthDate(month))
export const formatMonthLong = (month) => longMonth.format(monthDate(month))

// Axis ticks: ₹0, ₹50K, ₹1.2L ... (Indian grouping, short).
const compactMoney = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', notation: 'compact', maximumFractionDigits: 1 })
export const formatMoneyCompact = (value) => compactMoney.format(value)

// Chart rows. `amount` is a number ONLY for drawing bar lengths; text shows `value` (exact).
export const toMonthRows = (months) =>
  months.map((row) => ({ ...row, label: formatMonthShort(row.month), amount: Number(row.value) }))
export const toStageRows = (stages) =>
  stages.map((row) => ({ ...row, label: DEAL_STAGE[row.stage]?.label ?? row.stage }))
export const toSourceRows = (sources) =>
  sources.map((row) => ({ ...row, label: LEAD_SOURCE[row.source]?.label ?? row.source }))

const stageLabel = (stage) => DEAL_STAGE[stage]?.label ?? stage
const statusLabel = (status) => LEAD_STATUS[status]?.label ?? status
const KIND = { CUSTOMER: 'customer', LEAD: 'lead', DEAL: 'deal', TASK: 'task' }

// One readable line per audit entry: "Asha moved deal "Website" from New to Proposal".
export function describeActivity(item) {
  const kind = KIND[item.entityType] ?? 'record'
  const name = item.entityName ? `“${item.entityName}”` : `a deleted ${kind}`
  const assignee = item.details?.assigneeName ?? 'someone who left'
  switch (item.action) {
    case 'customer.created': return `added customer ${name}`
    case 'customer.updated': return `updated customer ${name}`
    case 'customer.archived': return `archived customer ${name}`
    case 'lead.created': return `added lead ${name}`
    case 'lead.updated': return `updated lead ${name}`
    case 'lead.status_changed':
      return `moved lead ${name} from ${statusLabel(item.details?.from)} to ${statusLabel(item.details?.to)}`
    case 'lead.assigned': return `assigned lead ${name} to ${assignee}`
    case 'lead.auto_assigned': return `automatically assigned lead ${name} to ${assignee}`
    case 'lead.unassigned': return `unassigned lead ${name}`
    case 'lead.allocation_requested': return `asked for automatic assignment of lead ${name}`
    case 'lead.converted': return `converted lead ${name} into a customer`
    case 'lead.archived': return `archived lead ${name}`
    case 'deal.created': return `added deal ${name}`
    case 'deal.updated': return `updated deal ${name}`
    case 'deal.assigned': return `assigned deal ${name} to ${assignee}`
    case 'deal.stage_changed':
      return `moved deal ${name} from ${stageLabel(item.details?.from)} to ${stageLabel(item.details?.to)}`
    case 'deal.deleted': return `deleted a deal`
    case 'task.created': return `added task ${name}`
    case 'task.updated': return `updated task ${name}`
    case 'task.deleted': return `deleted a task`
    default: return `changed ${kind} ${name}`
  }
}

// Where an activity entry links to (null when the record can't be opened).
export function activityPath(organizationId, item) {
  if (!item.canOpen) return null
  if (item.entityType === 'CUSTOMER') return `/app/${organizationId}/customers/${item.entityId}`
  if (item.entityType === 'LEAD') return `/app/${organizationId}/leads/${item.entityId}`
  if (item.entityType === 'DEAL') return `/app/${organizationId}/deals/${item.entityId}`
  if (item.entityType === 'TASK') return `/app/${organizationId}/tasks?task=${item.entityId}`
  return null
}
