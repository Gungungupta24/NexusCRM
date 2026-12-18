// The organization's current plan: reading it (cached), showing it, and its expiry.
import { effectivePlan, hasProAccess, PLANS } from "../../config/plans.js";
import { prisma } from "../../config/prisma.js";
import { getOrLoad, invalidateScope } from "../../utils/cache.js";
import { countUsage } from "../../utils/planLimits.js";
import { TRANSACTION_OPTIONS } from "../../utils/transaction.js";
import { notify } from "../notifications/notifications.service.js";
import { paymentsEnabled } from "./razorpay.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const SUBSCRIPTION_SCOPE = "subscription";
const SUBSCRIPTION_TTL_SECONDS = 60;

// Call after every committed change of a subscription.
export const invalidateSubscription = (organizationId) => invalidateScope(organizationId, SUBSCRIPTION_SCOPE);

/**
 * The subscription, from the cache if possible. For READING only: whatever writes (limits,
 * reminders, payments) reads the row inside its own transaction.
 * Cached is the expiry date, never the answer "is Pro". Callers compare the date with the clock
 * on every request, so a cached copy can't extend an expired plan.
 */
export async function getSubscription(organizationId) {
  const { value } = await getOrLoad({
    organizationId,
    scope: SUBSCRIPTION_SCOPE,
    variant: "current",
    ttlSeconds: SUBSCRIPTION_TTL_SECONDS,
    load: () =>
      prisma.subscription.findUniqueOrThrow({
        where: { organizationId },
        select: { plan: true, status: true, startsAt: true, expiresAt: true },
      }),
  });
  // JSON has no dates: from the cache they come back as text.
  return { ...value, startsAt: new Date(value.startsAt), expiresAt: value.expiresAt && new Date(value.expiresAt) };
}

// Everything the billing page needs. Prices and limits come from here, so they exist only once.
export async function getOverview(organizationId) {
  const [subscription, usage] = await Promise.all([getSubscription(organizationId), countUsage(prisma, organizationId)]);
  return {
    subscription: {
      ...subscription,
      // `plan` is what was bought last; this is what counts now.
      effectivePlan: effectivePlan(subscription),
      status: subscription.plan === "PRO" && !hasProAccess(subscription) ? "EXPIRED" : subscription.status,
    },
    usage,
    plans: PLANS,
    paymentsEnabled,
  };
}

// Payments and expiry concern everybody who can act on them: all active admins.
export async function notifyAdmins(tx, { organizationId, deduplicationKey, ...notification }) {
  const admins = await tx.organizationMember.findMany({
    where: { organizationId, role: "ADMIN", isActive: true },
    select: { id: true },
  });
  for (const { id } of admins) {
    await notify(tx, { ...notification, organizationId, memberId: id, deduplicationKey: `${deduplicationKey}:${id}` });
  }
}

const EXPIRY_WARNING_MS = 3 * DAY_MS;
const SWEEP_SIZE = 200;

/**
 * Runs every hour in the worker: tells admins that Pro ends soon or has ended, and updates the
 * status. Access doesn't depend on it, because hasProAccess() looks at the date.
 */
export async function checkExpiries(now = new Date()) {
  const select = { id: true, organizationId: true, expiresAt: true };
  const orderBy = { expiresAt: "asc" };

  const ended = await prisma.subscription.findMany({
    where: { plan: "PRO", status: "ACTIVE", expiresAt: { lte: now } },
    orderBy,
    take: SWEEP_SIZE,
    select,
  });
  let expired = 0;
  for (const { id, organizationId, expiresAt } of ended) {
    const changed = await prisma.$transaction(async (tx) => {
      // The conditions again: a payment may have extended the plan a moment ago.
      const { count } = await tx.subscription.updateMany({
        where: { id, status: "ACTIVE", expiresAt: { lte: now } },
        data: { status: "EXPIRED" },
      });
      if (count === 0) return false;
      await notifyAdmins(tx, {
        organizationId,
        type: "SUBSCRIPTION_EXPIRING",
        title: "Your Pro plan has ended",
        message: "You are on the Free plan now. All your data is still there. Renew Pro to use its features again.",
        relatedEntityType: "SUBSCRIPTION",
        relatedEntityId: id,
        deduplicationKey: `subscription-ended:${expiresAt.getTime()}`,
      });
      await tx.auditLog.create({
        data: { organizationId, action: "subscription.expired", entityType: "SUBSCRIPTION", entityId: id, metadata: { expiresAt } },
      });
      return true;
    }, TRANSACTION_OPTIONS);
    if (!changed) continue;
    expired += 1;
    await invalidateSubscription(organizationId);
  }

  const ending = await prisma.subscription.findMany({
    where: { plan: "PRO", expiresAt: { gt: now, lte: new Date(now.getTime() + EXPIRY_WARNING_MS) } },
    orderBy,
    take: SWEEP_SIZE,
    select,
  });
  for (const { id, organizationId, expiresAt } of ending) {
    // The key contains the expiry date: one warning per period, however often this runs.
    await notifyAdmins(prisma, {
      organizationId,
      type: "SUBSCRIPTION_EXPIRING",
      title: "Your Pro plan ends soon",
      message: `It ends in less than 3 days. Renew now and ${PLANS.PRO.validityDays} days are added to the remaining time.`,
      relatedEntityType: "SUBSCRIPTION",
      relatedEntityId: id,
      deduplicationKey: `subscription-ending:${expiresAt.getTime()}`,
    });
  }
  return { expired, endingSoon: ending.length };
}
