// Lead data hooks, labels and form schemas.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { apiDelete, apiGet, apiList, apiPatch, apiPost } from '../../lib/api.js'
import { customersKey, optionalEmail, optionalPhone, optionalText, requiredName, requireEmailOrPhone } from '../customers/customers.js'

export const LEAD_STATUS = {
  NEW: { label: 'New', tone: 'indigo' },
  CONTACTED: { label: 'Contacted', tone: 'amber' },
  QUALIFIED: { label: 'Qualified', tone: 'green' },
  CONVERTED: { label: 'Converted', tone: 'green' },
  LOST: { label: 'Lost', tone: 'neutral' },
}

export const LEAD_PRIORITY = {
  HIGH: { label: 'High', tone: 'red' },
  MEDIUM: { label: 'Medium', tone: 'amber' },
  LOW: { label: 'Low', tone: 'neutral' },
}

export const LEAD_SOURCE = {
  WEBSITE: { label: 'Website' },
  REFERRAL: { label: 'Referral' },
  SOCIAL_MEDIA: { label: 'Social media' },
  DIRECT: { label: 'Direct' },
  OTHER: { label: 'Other' },
}

const leadFields = z.object({
  name: requiredName,
  email: optionalEmail,
  phone: optionalPhone,
  companyName: optionalText(150),
  source: z.enum(Object.keys(LEAD_SOURCE)),
  priority: z.enum(Object.keys(LEAD_PRIORITY)),
  description: optionalText(5000),
})
export const leadSchema = leadFields.superRefine(requireEmailOrPhone)

// While creating, the admin can assign the lead right away ('' = nobody yet).
export const newLeadSchema = leadFields.extend({ assignedMemberId: z.string() }).superRefine(requireEmailOrPhone)

const baseUrl = (organizationId) => `/organizations/${organizationId}/leads`
const leadsKey = (organizationId) => ['organization', organizationId, 'leads']
const listKey = (organizationId) => [...leadsKey(organizationId), 'list']

export function useLeads(organizationId, params) {
  return useQuery({
    queryKey: [...listKey(organizationId), params],
    queryFn: () => apiList(baseUrl(organizationId), params),
    placeholderData: keepPreviousData,
  })
}

// The worker normally assigns a lead within seconds. After a minute something is slow or
// down, so stop asking; the lead is assigned later or can be assigned by hand.
const ALLOCATION_WAIT_MS = 60_000
const isBeingAllocated = (lead) =>
  lead?.allocationStatus === 'PENDING' && Date.now() - new Date(lead.allocationRequestedAt).getTime() < ALLOCATION_WAIT_MS

export function useLead(organizationId, leadId) {
  return useQuery({
    queryKey: [...leadsKey(organizationId), 'detail', leadId],
    queryFn: async () => (await apiGet(`${baseUrl(organizationId)}/${leadId}`)).lead,
    refetchInterval: (query) => (isBeingAllocated(query.state.data) ? 2_000 : false),
  })
}

// Creates without a leadId, updates with one.
export function useSaveLead(organizationId, leadId) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (values) =>
      (leadId
        ? await apiPatch(`${baseUrl(organizationId)}/${leadId}`, values)
        : await apiPost(baseUrl(organizationId), values)
      ).lead,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: leadsKey(organizationId) }),
  })
}

export function useAssignLead(organizationId, leadId) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (memberId) => (await apiPost(`${baseUrl(organizationId)}/${leadId}/assign`, { memberId })).lead,
    // The previous employee's open tasks on the lead move to the new assignee (backend).
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: leadsKey(organizationId) })
      queryClient.invalidateQueries({ queryKey: ['organization', organizationId, 'tasks'] })
    },
  })
}

export function useAutoAssignLead(organizationId, leadId) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => (await apiPost(`${baseUrl(organizationId)}/${leadId}/allocate`)).lead,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: leadsKey(organizationId) }),
  })
}

export function useConvertLead(organizationId, leadId) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => apiPost(`${baseUrl(organizationId)}/${leadId}/convert`),
    // Conversion changes a lead AND adds a customer.
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: leadsKey(organizationId) })
      queryClient.invalidateQueries({ queryKey: customersKey(organizationId) })
    },
  })
}

export function useArchiveLead(organizationId, leadId) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => (await apiDelete(`${baseUrl(organizationId)}/${leadId}`)).lead,
    // Archiving also cancels the lead's open tasks.
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: listKey(organizationId) })
      queryClient.invalidateQueries({ queryKey: ['organization', organizationId, 'tasks'] })
    },
  })
}
