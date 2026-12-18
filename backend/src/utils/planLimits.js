// Enforces "how many records may this organization have?" for the current plan.
import { effectivePlan, PLANS } from "../config/plans.js";
import { AppError } from "./AppError.js";
import { lockOrganizationResource } from "./transaction.js";

// A lead is "active" while somebody still has to work on it.
export const ACTIVE_LEAD_STATUSES = ["NEW", "CONTACTED", "QUALIFIED"];

const RESOURCES = {
  // Same name as lockOrganizationMembers(), so both take the same lock.
  members: {
    label: "active members",
    count: (tx, organizationId) => tx.organizationMember.count({ where: { organizationId, isActive: true } }),
  },
  activeCustomers: {
    label: "active customers",
    // Customers with status INACTIVE still count: only archiving frees a slot.
    count: (tx, organizationId) => tx.customer.count({ where: { organizationId, archivedAt: null } }),
  },
  activeLeads: {
    label: "active leads",
    count: (tx, organizationId) =>
      tx.lead.count({ where: { organizationId, archivedAt: null, status: { in: ACTIVE_LEAD_STATUSES } } }),
  },
};

// How much of every limited resource an organization uses right now.
export async function countUsage(db, organizationId) {
  const entries = Object.entries(RESOURCES).map(async ([resource, { count }]) => [resource, await count(db, organizationId)]);
  return Object.fromEntries(await Promise.all(entries));
}

/**
 * Throws 403 PLAN_LIMIT_REACHED if one more `resource` would exceed the plan.
 * Must run in the SAME transaction as the insert, before it.
 *
 * The lock makes this safe under concurrency: with 49 of 50 customers, two simultaneous
 * requests would otherwise both count 49 and both insert. With it, the second request waits
 * until the first commits, then counts 50 and is refused.
 */
export async function assertWithinPlanLimit(tx, organizationId, resource) {
  const subscription = await tx.subscription.findUnique({
    where: { organizationId },
    select: { plan: true, expiresAt: true },
  });
  const plan = PLANS[effectivePlan(subscription)];
  const limit = plan.limits[resource];
  if (limit === null) return; // unlimited: no need to lock or count

  await lockOrganizationResource(tx, organizationId, resource);

  const { label, count } = RESOURCES[resource];
  const current = await count(tx, organizationId);
  if (current >= limit) {
    throw new AppError(
      403,
      "PLAN_LIMIT_REACHED",
      `The ${plan.name} plan allows up to ${limit} ${label}. Everything you have stays available, but no more can be added`,
      { resource, limit, current },
    );
  }
}
