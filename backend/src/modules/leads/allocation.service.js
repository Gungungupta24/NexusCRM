// Automatic lead allocation: gives a lead to the employee with the fewest active leads.
//
// Life of Lead.allocationStatus:
//   PENDING               saved together with the lead; the worker still has to assign it
//   ASSIGNED              done
//   NO_ELIGIBLE_EMPLOYEE  nobody to assign it to; an admin can retry or assign by hand
//   FAILED                every attempt failed; same options
// PENDING is the source of truth, the Redis job is only a "please look at this lead" signal.
// Losing a job is therefore harmless (reconciliation adds it again), and so is a duplicate one
// (the second run finds that the lead is no longer PENDING).
import { prisma } from "../../config/prisma.js";
import { hasProAccess } from "../../config/plans.js";
import { enqueueLeadAllocation } from "../../queues/leadAllocation.queue.js";
import { ACTIVE_LEAD_STATUSES } from "../../utils/planLimits.js";
import { lockOrganizationMembers, TRANSACTION_OPTIONS } from "../../utils/transaction.js";
import { invalidateDashboard } from "../dashboard/dashboard.cache.js";

// Both the Pro plan and the organization's own switch are needed. Read at the moment of use.
export async function getAllocationAccess(db, organizationId) {
  const { autoAllocationEnabled, subscription } = await db.organization.findUniqueOrThrow({
    where: { id: organizationId },
    select: { autoAllocationEnabled: true, subscription: { select: { plan: true, expiresAt: true } } },
  });
  const pro = hasProAccess(subscription);
  return { pro, enabled: autoAllocationEnabled, allowed: pro && autoAllocationEnabled };
}

// Fewest active leads first. Equal workloads: whoever joined first, then the lower id, so the
// same situation always gives the same answer.
export function pickLeastLoaded(candidates) {
  return (
    candidates.toSorted(
      (a, b) => a.activeLeads - b.activeLeads || a.joinedAt - b.joinedAt || (a.id < b.id ? -1 : 1),
    )[0] ?? null
  );
}

// Eligible = active EMPLOYEE of THIS organization. Admins get leads only by manual assignment.
async function findCandidates(tx, organizationId) {
  const members = await tx.organizationMember.findMany({
    where: { organizationId, role: "EMPLOYEE", isActive: true },
    select: {
      id: true,
      joinedAt: true,
      _count: { select: { leadsAssigned: { where: { archivedAt: null, status: { in: ACTIVE_LEAD_STATUSES } } } } },
    },
  });
  return members.map(({ id, joinedAt, _count }) => ({ id, joinedAt, activeLeads: _count.leadsAssigned }));
}

/**
 * Assigns one PENDING lead. Safe to run twice or concurrently for the same lead.
 *
 * Lock order: the lead row, then the organization's "members" lock. That second lock
 *  - makes allocations of one organization take turns. Otherwise two different leads could
 *    both count "Ravi has the fewest" at the same moment and both go to Ravi;
 *  - prevents the chosen employee from being deactivated before we commit.
 */
export async function allocateLead({ organizationId, leadId }) {
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT "id" FROM "Lead"
      WHERE "organizationId" = ${organizationId}::uuid AND "id" = ${leadId}::uuid
      FOR UPDATE`;
    const lead = await tx.lead.findUnique({
      where: { organizationId_id: { organizationId, id: leadId } },
      select: { name: true, status: true, archivedAt: true, assignedMemberId: true, allocationStatus: true, allocationRequestedAt: true },
    });
    if (!lead) return { outcome: "NOT_FOUND" };
    if (lead.allocationStatus !== "PENDING") return { outcome: "ALREADY_HANDLED" };

    const setLead = (data) =>
      tx.lead.update({ where: { organizationId_id: { organizationId, id: leadId } }, data, select: { id: true } });

    // Things may have changed while the job was waiting: closed or archived lead, plan
    // expired, switch turned off.
    const stillOpen = !lead.archivedAt && !lead.assignedMemberId && ACTIVE_LEAD_STATUSES.includes(lead.status);
    if (!stillOpen || !(await getAllocationAccess(tx, organizationId)).allowed) {
      await setLead({ allocationStatus: lead.assignedMemberId ? "ASSIGNED" : "NOT_REQUESTED" });
      return { outcome: "NOT_NEEDED" };
    }

    await lockOrganizationMembers(tx, organizationId);
    const employee = pickLeastLoaded(await findCandidates(tx, organizationId));
    if (!employee) {
      await setLead({ allocationStatus: "NO_ELIGIBLE_EMPLOYEE" });
      return { outcome: "NO_ELIGIBLE_EMPLOYEE" };
    }

    await setLead({ assignedMemberId: employee.id, allocationStatus: "ASSIGNED" });
    await tx.notification.create({
      data: {
        organizationId,
        memberId: employee.id,
        type: "LEAD_ASSIGNED",
        title: "New lead assigned to you",
        message: `${lead.name} was assigned to you automatically.`,
        relatedEntityType: "LEAD",
        relatedEntityId: leadId,
        // Unique per request: the database itself refuses a second notification for it.
        deduplicationKey: `lead-allocation:${leadId}:${lead.allocationRequestedAt?.getTime() ?? 0}`,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId,
        userId: null, // done by the system, not by a person
        action: "lead.auto_assigned",
        entityType: "LEAD",
        entityId: leadId,
        metadata: { to: employee.id, previousActiveLeads: employee.activeLeads },
      },
    });
    return { outcome: "ASSIGNED", memberId: employee.id };
  }, TRANSACTION_OPTIONS);

  if (result.outcome === "ASSIGNED") await invalidateDashboard(organizationId);
  return result;
}

// After the last attempt. Only PENDING leads: somebody may have assigned it by hand meanwhile.
export async function markAllocationFailed({ organizationId, leadId }) {
  await prisma.lead.updateMany({
    where: { organizationId, id: leadId, allocationStatus: "PENDING" },
    data: { allocationStatus: "FAILED" },
  });
}

const STALE_AFTER_MS = 2 * 60 * 1000;
const SWEEP_SIZE = 100;

/**
 * Safety net: queues leads again that are PENDING for too long (Redis was down when the lead
 * was saved, or the job was lost). System job, so it looks at all organizations, but every
 * queued job carries its own organizationId.
 */
export async function reconcilePendingAllocations(now = new Date()) {
  const leads = await prisma.lead.findMany({
    where: { allocationStatus: "PENDING", allocationRequestedAt: { lt: new Date(now.getTime() - STALE_AFTER_MS) } },
    orderBy: { allocationRequestedAt: "asc" },
    take: SWEEP_SIZE,
    select: { id: true, organizationId: true, allocationRequestedAt: true },
  });
  let queued = 0;
  for (const lead of leads) {
    const ok = await enqueueLeadAllocation({
      organizationId: lead.organizationId,
      leadId: lead.id,
      requestedAt: lead.allocationRequestedAt,
    });
    if (!ok) break; // Redis is down: the next run tries again
    queued += 1;
  }
  return { found: leads.length, queued };
}
