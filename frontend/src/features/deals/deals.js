// Deal data hooks, stage labels, form schema, and the optimistic move on the board.
import { keepPreviousData, useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { apiDelete, apiGet, apiList, apiPatch, apiPost } from '../../lib/api.js'
import { today } from '../../lib/format.js'
import { subtractMoney, sumMoney } from '../../lib/money.js'
import { customersKey, optionalText } from '../customers/customers.js'

// In pipeline order, which is also the order of the board's columns.
export const DEAL_STAGE = {
  NEW: { label: 'New', tone: 'indigo', open: true },
  CONTACTED: { label: 'Contacted', tone: 'indigo', open: true },
  PROPOSAL: { label: 'Proposal', tone: 'amber', open: true },
  NEGOTIATION: { label: 'Negotiation', tone: 'amber', open: true },
  WON: { label: 'Won', tone: 'green', open: false },
  LOST: { label: 'Lost', tone: 'neutral', open: false },
}

export const dealSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(200, 'Title is too long'),
  customerId: z.string().min(1, 'Choose a customer'),
  amount: z
    .string()
    .trim()
    .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Enter an amount like 45000 or 45000.50'),
  expectedClosingDate: z.string(),
  description: optionalText(5000),
  assignedMemberId: z.string().optional(), // only admins choose it, while creating ('' = themselves)
})

export const isOverdue = (deal) =>
  DEAL_STAGE[deal.stage].open && Boolean(deal.expectedClosingDate) && deal.expectedClosingDate < today()

const baseUrl = (organizationId) => `/organizations/${organizationId}/deals`
const dealsKey = (organizationId) => ['organization', organizationId, 'deals']
const boardKey = (organizationId) => [...dealsKey(organizationId), 'board']
const listKey = (organizationId) => [...dealsKey(organizationId), 'list']
const moveKey = (organizationId) => ['move-deal', organizationId]

export function useDealBoard(organizationId, filters) {
  return useQuery({
    queryKey: [...boardKey(organizationId), filters],
    queryFn: async () => (await apiGet(`${baseUrl(organizationId)}/board`, { params: filters })).columns,
    placeholderData: keepPreviousData,
  })
}

export function useDeals(organizationId, params) {
  return useQuery({
    queryKey: [...listKey(organizationId), params],
    queryFn: () => apiList(baseUrl(organizationId), params),
    placeholderData: keepPreviousData,
  })
}

export function useDeal(organizationId, dealId) {
  return useQuery({
    queryKey: [...dealsKey(organizationId), 'detail', dealId],
    queryFn: async () => (await apiGet(`${baseUrl(organizationId)}/${dealId}`)).deal,
  })
}

export function useDealActivity(organizationId, dealId, page) {
  return useQuery({
    queryKey: [...dealsKey(organizationId), 'activity', dealId, page],
    queryFn: () => apiList(`${baseUrl(organizationId)}/${dealId}/activity`, { page, pageSize: 10 }),
    placeholderData: keepPreviousData,
  })
}

// Creates without a dealId, updates with one.
export function useSaveDeal(organizationId, dealId) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (values) =>
      (dealId
        ? await apiPatch(`${baseUrl(organizationId)}/${dealId}`, values)
        : await apiPost(baseUrl(organizationId), values)
      ).deal,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: dealsKey(organizationId) }),
  })
}

export function useDeleteDeal(organizationId, dealId) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => apiDelete(`${baseUrl(organizationId)}/${dealId}`),
    // Not the deal itself: refetching it would answer 404.
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: boardKey(organizationId) })
      queryClient.invalidateQueries({ queryKey: listKey(organizationId) })
      queryClient.invalidateQueries({ queryKey: customersKey(organizationId) })
    },
  })
}

// ── Moving a deal ───────────────────────────────────────────────────────────────

// Same order as getBoard() in the backend: open columns by closing date (none = last), closed
// columns by most recently closed. Ids are UUIDv7, so a higher id means a newer deal.
function compareDeals(a, b) {
  const newestFirst = a.id < b.id ? 1 : -1
  if (!DEAL_STAGE[a.stage].open) return (b.closedAt ?? '').localeCompare(a.closedAt ?? '') || newestFirst
  return (a.expectedClosingDate ?? '9999').localeCompare(b.expectedClosingDate ?? '9999') || newestFirst
}

// Puts `deal` into the column of deal.stage and out of `fromStage`, and corrects both totals.
function placeDeal(columns, deal, fromStage) {
  return columns.map((column) => {
    if (column.stage === fromStage) {
      return {
        ...column,
        count: column.count - 1,
        totalAmount: subtractMoney(column.totalAmount, deal.amount),
        deals: column.deals.filter((item) => item.id !== deal.id),
      }
    }
    if (column.stage === deal.stage) {
      return {
        ...column,
        count: column.count + 1,
        totalAmount: sumMoney([column.totalAmount, deal.amount]),
        deals: [...column.deals, deal].sort(compareDeals),
      }
    }
    return column
  })
}

/**
 * Moves a deal on the board before the server answers (optimistic update).
 *
 * A failed move puts back only its own card. Restoring a copy of the whole board would also
 * undo other moves made in the meantime. The board keeps a card locked while its move is being
 * saved (usePendingMoves), so there is never more than one move per deal.
 *
 * Callbacks are options of the hook, not of mutate(): TanStack calls the ones passed to
 * mutate() only for the most recent call, so quick moves would lose their error message.
 */
export function useMoveDeal(organizationId, { onSuccess, onError } = {}) {
  const queryClient = useQueryClient()
  const key = boardKey(organizationId)

  const place = (deal, fromStage) =>
    queryClient.setQueriesData({ queryKey: key }, (columns) => {
      // Skip boards that don't show this deal where we expect it (e.g. other filters).
      const shown = columns?.find((column) => column.stage === fromStage)?.deals.some((item) => item.id === deal.id)
      return shown ? placeDeal(columns, deal, fromStage) : columns
    })

  return useMutation({
    mutationKey: moveKey(organizationId),
    mutationFn: async ({ deal, stage }) => (await apiPatch(`${baseUrl(organizationId)}/${deal.id}/stage`, { stage })).deal,
    onMutate: async ({ deal, stage }) => {
      // A refetch that started before the move would put the card back: stop it first.
      await queryClient.cancelQueries({ queryKey: key })
      place({ ...deal, stage, closedAt: DEAL_STAGE[stage].open ? null : new Date().toISOString() }, deal.stage)
    },
    onSuccess: (saved) => onSuccess?.(saved),
    onError: (error, { deal, stage }) => {
      place(deal, stage)
      onError?.(error, deal)
    },
    onSettled: () => {
      // Load the real state after the LAST running move. Earlier, the answer could still lack
      // the other moves and make their cards jump back for a moment.
      if (queryClient.isMutating({ mutationKey: moveKey(organizationId) }) === 1) {
        return queryClient.invalidateQueries({ queryKey: dealsKey(organizationId) })
      }
    },
  })
}

// Ids of the deals whose move is still being saved.
export function usePendingMoves(organizationId) {
  return useMutationState({
    filters: { mutationKey: moveKey(organizationId), status: 'pending' },
    select: (mutation) => mutation.state.variables?.deal.id,
  })
}
