// Plan, payments and Razorpay Checkout.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiGet, apiList, apiPost } from '../../lib/api.js'
import { organizationQueryKey } from '../organizations/organizations.js'

export const PAYMENT_STATUS = {
  CREATED: { label: 'Not completed', tone: 'neutral' },
  PAID: { label: 'Paid', tone: 'green' },
  FAILED: { label: 'Failed', tone: 'red' },
}

const billingKey = (organizationId) => ['organization', organizationId, 'billing']

// { subscription, usage, plans, paymentsEnabled }. Prices and limits come from the server.
export function useSubscription(organizationId) {
  return useQuery({
    queryKey: [...billingKey(organizationId), 'subscription'],
    queryFn: () => apiGet(`/organizations/${organizationId}/subscription`),
    staleTime: 0, // usage changes with every customer, lead and member
  })
}

export function usePayments(organizationId, params) {
  return useQuery({
    queryKey: [...billingKey(organizationId), 'payments', params],
    queryFn: () => apiList(`/organizations/${organizationId}/payments`, params),
    placeholderData: keepPreviousData,
  })
}

const CHECKOUT_URL = 'https://checkout.razorpay.com/v1/checkout.js'
let checkoutScript = null

// Razorpay's own script, loaded when somebody first pays. Razorpay requires it to come from
// their server. Card details are typed into their window and never reach our page or API.
function loadCheckout() {
  checkoutScript ??= new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = CHECKOUT_URL
    script.onload = () => resolve(window.Razorpay)
    script.onerror = () => {
      script.remove()
      checkoutScript = null // the next click tries again
      reject(new Error("The payment window couldn't be loaded. Check your connection or ad blocker and try again."))
    }
    document.head.append(script)
  })
  return checkoutScript
}

// Resolves with the signed result, or with null if the window was closed without paying.
// After a failed attempt the window stays open and offers another try.
function openCheckout(Razorpay, { order, organizationName }) {
  return new Promise((resolve) => {
    new Razorpay({
      key: order.keyId,
      order_id: order.id,
      amount: order.amountInPaise,
      currency: order.currency,
      name: 'NexusCRM',
      description: `${order.planName} plan for ${organizationName}`,
      theme: { color: '#4f46e5' },
      handler: resolve,
      modal: { ondismiss: () => resolve(null) },
    }).open()
  })
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// The money is gone at this point, so don't give up at the first network problem. Repeating is
// safe: the server applies a payment only once.
async function verifyWithRetry(organizationId, result) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await apiPost(`/organizations/${organizationId}/payments/verify`, result)
    } catch (error) {
      const temporary = error.status === 0 || error.status >= 500 || error.code === 'PAYMENT_NOT_CAPTURED'
      if (!temporary || attempt === 3) {
        error.afterPayment = true
        throw error
      }
      await wait(2000 * attempt)
    }
  }
}

// The whole purchase. Result: 'paid' or 'cancelled'.
export function useBuyPro(organization) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const Razorpay = await loadCheckout()
      const { alreadyPaid, order } = await apiPost(`/organizations/${organization.id}/payments/create-order`)
      if (alreadyPaid) return 'paid' // an earlier payment that we hadn't heard of
      const result = await openCheckout(Razorpay, { order, organizationName: organization.name })
      if (!result) return 'cancelled'
      await verifyWithRetry(organization.id, result)
      return 'paid'
    },
    // The organization's key is the prefix of all its data: plan badge, limits, history, ...
    onSettled: () => queryClient.invalidateQueries({ queryKey: organizationQueryKey(organization.id) }),
  })
}
