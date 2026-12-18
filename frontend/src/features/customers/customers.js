// Customer data hooks and form schema.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { apiDelete, apiGet, apiList, apiPatch, apiPost } from '../../lib/api.js'

export const CUSTOMER_STATUS = {
  ACTIVE: { label: 'Active', tone: 'green' },
  INACTIVE: { label: 'Inactive', tone: 'neutral' },
}

const emailFormat = z.email()
// Optional in the form: an empty input is fine (the API stores it as "no value").
export const optionalEmail = z
  .string()
  .trim()
  .max(254, 'Email is too long')
  .refine((value) => value === '' || emailFormat.safeParse(value).success, 'Enter a valid email address')
export const optionalText = (max) => z.string().trim().max(max, `Use at most ${max} characters`)
// Same rule as the API (backend/src/utils/schemas.js): digits, spaces, "+" only at the start,
// "-", "(", ")", "."; 7 to 15 digits.
const isPhoneNumber = (value) => /^\+?[\d\s().-]+$/.test(value) && /^\d{7,15}$/.test(value.replace(/\D/g, ''))
export const optionalPhone = z
  .string()
  .trim()
  .max(30, 'Use at most 30 characters')
  .refine((value) => value === '' || isPhoneNumber(value), 'Enter a valid phone number')
// Customers and leads need at least one way to reach the person.
const CONTACT_REQUIRED = 'Add an email or a phone number'
export const requireEmailOrPhone = (values, ctx) => {
  if (values.email || values.phone) return
  for (const path of ['email', 'phone']) ctx.addIssue({ code: 'custom', path: [path], message: CONTACT_REQUIRED })
}
export const requiredName = z.string().trim().min(1, 'Name is required').max(150, 'Name is too long')

export const customerSchema = z
  .object({
    name: requiredName,
    email: optionalEmail,
    phone: optionalPhone,
    companyName: optionalText(150),
    address: optionalText(500),
    status: z.enum(Object.keys(CUSTOMER_STATUS)),
    notes: optionalText(5000),
  })
  .superRefine(requireEmailOrPhone)

const baseUrl = (organizationId) => `/organizations/${organizationId}/customers`
// Keys are nested, so invalidating customersKey refreshes lists, details and notes together.
export const customersKey = (organizationId) => ['organization', organizationId, 'customers']
const listKey = (organizationId) => [...customersKey(organizationId), 'list']
const detailKey = (organizationId, customerId) => [...customersKey(organizationId), 'detail', customerId]

export function useCustomers(organizationId, params) {
  return useQuery({
    queryKey: [...listKey(organizationId), params],
    queryFn: () => apiList(baseUrl(organizationId), params),
    placeholderData: keepPreviousData, // keep showing the old page while the next one loads
  })
}

export function useCustomer(organizationId, customerId) {
  return useQuery({
    queryKey: detailKey(organizationId, customerId),
    queryFn: async () => (await apiGet(`${baseUrl(organizationId)}/${customerId}`)).customer,
  })
}

// Creates without a customerId, updates with one.
export function useSaveCustomer(organizationId, customerId) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (values) =>
      (customerId
        ? await apiPatch(`${baseUrl(organizationId)}/${customerId}`, values)
        : await apiPost(baseUrl(organizationId), values)
      ).customer,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: customersKey(organizationId) }),
  })
}

export function useArchiveCustomer(organizationId, customerId) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => (await apiDelete(`${baseUrl(organizationId)}/${customerId}`)).customer,
    // Only the lists: refetching the archived customer itself would answer 404.
    // Archiving also cancels the customer's open tasks, so the task lists change too.
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: listKey(organizationId) })
      queryClient.invalidateQueries({ queryKey: ['organization', organizationId, 'tasks'] })
    },
  })
}

const notesKey = (organizationId, customerId) => [...detailKey(organizationId, customerId), 'notes']

export function useCustomerNotes(organizationId, customerId, page) {
  return useQuery({
    queryKey: [...notesKey(organizationId, customerId), page],
    queryFn: () => apiList(`${baseUrl(organizationId)}/${customerId}/notes`, { page, pageSize: 10 }),
    placeholderData: keepPreviousData,
  })
}

export function useAddNote(organizationId, customerId) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (values) => apiPost(`${baseUrl(organizationId)}/${customerId}/notes`, values),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: notesKey(organizationId, customerId) }),
  })
}
