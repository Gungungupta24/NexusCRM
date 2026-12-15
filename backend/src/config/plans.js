// Central plan configuration: change limits here, nowhere else.
// `null` means "no limit". Member limits and pricing are added with billing.
export const PLAN_LIMITS = {
  FREE: { activeCustomers: 50, activeLeads: 100 },
  PRO: { activeCustomers: null, activeLeads: null },
};

// The ONLY definition of Pro access. The expiry date decides, never `status` alone, so an
// expired subscription falls back to Free automatically, without any job having to run.
export function hasProAccess(subscription, now = new Date()) {
  return subscription?.plan === "PRO" && subscription.expiresAt !== null && subscription.expiresAt > now;
}

export function limitsFor(subscription) {
  return hasProAccess(subscription) ? PLAN_LIMITS.PRO : PLAN_LIMITS.FREE;
}
