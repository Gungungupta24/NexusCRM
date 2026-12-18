// Central plan configuration: change prices and limits here, nowhere else.
// `null` means "no limit".
export const PLANS = {
  FREE: {
    name: "Free",
    limits: { members: 3, activeCustomers: 50, activeLeads: 100 },
  },
  PRO: {
    name: "Pro",
    limits: { members: 20, activeCustomers: null, activeLeads: null },
    // Paise, like Razorpay: 49900 = INR 499. Whole numbers, so no rounding errors.
    priceInPaise: 49_900,
    currency: "INR",
    validityDays: 30,
  },
};

// The ONLY definition of Pro access. The expiry date decides, never `status` alone, so an
// expired subscription falls back to Free automatically, without any job having to run.
export function hasProAccess(subscription, now = new Date()) {
  return subscription?.plan === "PRO" && subscription.expiresAt !== null && subscription.expiresAt > now;
}

// The plan that counts right now: an expired Pro subscription counts as Free.
export const effectivePlan = (subscription, now) => (hasProAccess(subscription, now) ? "PRO" : "FREE");
