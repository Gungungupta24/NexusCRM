// Lead management (tenant-scoped): CRUD, manual assignment and conversion to a customer.
// Automatic assignment is in allocation.service.js.
import { prisma } from "../../config/prisma.js";
import { assertContactKept, assertUniqueEmail } from "../../utils/contacts.js";
import { AppError } from "../../utils/AppError.js";
import { paginationMeta, pickChanges, searchWhere, toSkipTake } from "../../utils/listing.js";
import { ACTIVE_LEAD_STATUSES, assertWithinPlanLimit } from "../../utils/planLimits.js";
import { TRANSACTION_OPTIONS } from "../../utils/transaction.js";
import { enqueueLeadAllocation } from "../../queues/leadAllocation.queue.js";
import { customerSelect } from "../customers/customers.service.js";
import { invalidateDashboard } from "../dashboard/dashboard.cache.js";
import { assertAssignable } from "../members/members.service.js";
import { notify } from "../notifications/notifications.service.js";
import { getAllocationAccess } from "./allocation.service.js";
import { cancelOpenTasks, moveOpenLeadTasks, removeCancelledReminders } from "../tasks/tasks.cascade.js";

const leadSelect = {
  id: true,
  name: true,
  email: true,
  phone: true,
  companyName: true,
  source: true,
  priority: true,
  status: true,
  description: true,
  allocationStatus: true,
  allocationRequestedAt: true,
  convertedAt: true,
  createdAt: true,
  updatedAt: true,
  assignedMember: { select: { id: true, isActive: true, user: { select: { name: true } } } },
  createdBy: { select: { id: true, user: { select: { name: true } } } },
  convertedCustomer: { select: { id: true, name: true, archivedAt: true } },
};

const leadNotFound = () => AppError.notFound("Lead not found");

// ADMIN: every lead of the organization. EMPLOYEE: only leads assigned to them.
export function leadScope({ organizationId, memberId, role }) {
  return { organizationId, archivedAt: null, ...(role === "ADMIN" ? {} : { assignedMemberId: memberId }) };
}

async function findLead(db, tenant, leadId) {
  const lead = await db.lead.findFirst({ where: { id: leadId, ...leadScope(tenant) }, select: leadSelect });
  if (!lead) throw leadNotFound();
  return lead;
}

/**
 * Reads a lead that is about to be changed, after locking its row.
 *
 * SELECT ... FOR UPDATE makes any other transaction that wants to change the same lead wait
 * until we commit. So what we check here (status, assignee, not converted) is still true when
 * we write. All lead changes go through this function.
 */
async function lockLead(tx, tenant, leadId) {
  await tx.$queryRaw`
    SELECT "id" FROM "Lead"
    WHERE "organizationId" = ${tenant.organizationId}::uuid AND "id" = ${leadId}::uuid
    FOR UPDATE`;
  return findLead(tx, tenant, leadId);
}

function assertNotConverted(lead) {
  if (lead.status === "CONVERTED" || lead.convertedCustomer) {
    throw new AppError(409, "LEAD_ALREADY_CONVERTED", "This lead has already been converted to a customer");
  }
}

const assignmentData = (memberId) => ({
  assignedMemberId: memberId,
  allocationStatus: memberId ? "ASSIGNED" : "NOT_REQUESTED",
});

// People don't need to be told what they did themselves.
async function notifyAssignee(tx, tenant, lead) {
  const memberId = lead.assignedMember?.id;
  if (!memberId || memberId === tenant.memberId) return;
  await notify(tx, {
    organizationId: tenant.organizationId,
    memberId,
    type: "LEAD_ASSIGNED",
    title: "New lead assigned to you",
    message: lead.name,
    relatedEntityType: "LEAD",
    relatedEntityId: lead.id,
  });
}

const pendingAllocation = () => ({ allocationStatus: "PENDING", allocationRequestedAt: new Date() });

// Called after the commit: the worker must be able to see the lead.
const queueAllocation = (organizationId, lead) =>
  enqueueLeadAllocation({ organizationId, leadId: lead.id, requestedAt: lead.allocationRequestedAt });

export async function listLeads(tenant, { search, status, priority, source, assignedMemberId, ...pagination }) {
  const where = {
    AND: [
      leadScope(tenant),
      {
        status,
        priority,
        source,
        assignedMemberId: assignedMemberId === "unassigned" ? null : assignedMemberId, // undefined = no filter
      },
      searchWhere(search, ["name", "email", "phone", "companyName"]),
    ],
  };
  const [leads, total] = await Promise.all([
    prisma.lead.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...toSkipTake(pagination),
      select: leadSelect,
    }),
    prisma.lead.count({ where }),
  ]);
  return { leads, meta: paginationMeta(pagination, total) };
}

export function getLead(tenant, leadId) {
  return findLead(prisma, tenant, leadId);
}

export async function createLead(tenant, userId, { assignedMemberId = null, ...input }) {
  const { organizationId, memberId } = tenant;
  const result = await prisma.$transaction(async (tx) => {
    if (assignedMemberId) await assertAssignable(tx, organizationId, assignedMemberId);
    // PENDING is saved in the same transaction as the lead. If adding the job to Redis fails
    // afterwards, the request isn't lost: reconciliation finds the PENDING lead.
    const autoAllocate = !assignedMemberId && (await getAllocationAccess(tx, organizationId)).allowed;
    await assertWithinPlanLimit(tx, organizationId, "activeLeads");
    await assertUniqueEmail(tx, { organizationId, model: "lead", email: input.email });

    const lead = await tx.lead.create({
      data: { ...input, ...(autoAllocate ? pendingAllocation() : assignmentData(assignedMemberId)), organizationId, createdByMemberId: memberId },
      select: leadSelect,
    });
    await tx.auditLog.create({
      data: {
        organizationId,
        userId,
        action: "lead.created",
        entityType: "LEAD",
        entityId: lead.id,
        metadata: { assignedMemberId },
      },
    });
    await notifyAssignee(tx, tenant, lead);
    return lead;
  }, TRANSACTION_OPTIONS);
  if (result.allocationStatus === "PENDING") await queueAllocation(organizationId, result);
  await invalidateDashboard(organizationId);
  return result;
}

export async function updateLead(tenant, userId, leadId, input) {
  const { organizationId, role } = tenant;
  if (role !== "ADMIN" && Object.keys(input).some((field) => field !== "status")) {
    throw AppError.forbidden("Employees can only change the status of a lead");
  }

  const result = await prisma.$transaction(async (tx) => {
    const current = await lockLead(tx, tenant, leadId);
    assertNotConverted(current);

    const changes = pickChanges(current, input);
    if (Object.keys(changes).length === 0) return current;
    assertContactKept(current, changes);

    // Reopening a LOST lead makes it active again, so it needs a free slot in the plan.
    const reopens = changes.status && !ACTIVE_LEAD_STATUSES.includes(current.status);
    if (reopens) await assertWithinPlanLimit(tx, organizationId, "activeLeads");
    if (changes.email) await assertUniqueEmail(tx, { organizationId, model: "lead", email: changes.email, exceptId: leadId });

    const lead = await tx.lead.update({
      where: { organizationId_id: { organizationId, id: leadId } },
      data: changes,
      select: leadSelect,
    });
    await tx.auditLog.create({
      data: {
        organizationId,
        userId,
        action: changes.status ? "lead.status_changed" : "lead.updated",
        entityType: "LEAD",
        entityId: leadId,
        metadata: {
          changedFields: Object.keys(changes),
          ...(changes.status ? { from: current.status, to: changes.status } : {}),
        },
      },
    });
    return lead;
  }, TRANSACTION_OPTIONS);
  await invalidateDashboard(organizationId);
  return result;
}

export async function assignLead(tenant, userId, leadId, memberId) {
  const { organizationId } = tenant;
  const result = await prisma.$transaction(async (tx) => {
    const current = await lockLead(tx, tenant, leadId);
    assertNotConverted(current);

    const previousMemberId = current.assignedMember?.id ?? null;
    if (previousMemberId === memberId) return current;
    if (memberId) await assertAssignable(tx, organizationId, memberId);

    const lead = await tx.lead.update({
      where: { organizationId_id: { organizationId, id: leadId } },
      data: assignmentData(memberId),
      select: leadSelect,
    });
    await tx.auditLog.create({
      data: {
        organizationId,
        userId,
        action: memberId ? "lead.assigned" : "lead.unassigned",
        entityType: "LEAD",
        entityId: leadId,
        metadata: { from: previousMemberId, to: memberId },
      },
    });
    await notifyAssignee(tx, tenant, lead);
    // The previous employee can't open the lead any more, so their open tasks on it move along.
    await moveOpenLeadTasks(tx, tenant, { userId, leadId, fromMemberId: previousMemberId, toMemberId: memberId });
    return lead;
  }, TRANSACTION_OPTIONS);
  await invalidateDashboard(organizationId);
  return result;
}

// Asks for automatic assignment of an existing lead: after NO_ELIGIBLE_EMPLOYEE or FAILED, or
// for a lead that was added before the feature was turned on.
export async function requestAllocation(tenant, userId, leadId) {
  const { organizationId } = tenant;
  const lead = await prisma.$transaction(async (tx) => {
    const current = await lockLead(tx, tenant, leadId);
    assertNotConverted(current);
    if (current.assignedMember) {
      throw new AppError(409, "LEAD_ALREADY_ASSIGNED", "This lead is already assigned. Unassign it first");
    }
    if (!ACTIVE_LEAD_STATUSES.includes(current.status)) {
      throw new AppError(409, "LEAD_LOST", "This lead is marked as lost. Reopen it before assigning it");
    }
    const { pro, enabled } = await getAllocationAccess(tx, organizationId);
    if (!pro) throw new AppError(403, "PRO_REQUIRED", "Automatic lead assignment requires the Pro plan");
    if (!enabled) throw new AppError(409, "AUTO_ALLOCATION_DISABLED", "Turn on automatic lead assignment first");
    // Already waiting: only queue it again below (same job id, so no duplicate).
    if (current.allocationStatus === "PENDING") return current;

    const updated = await tx.lead.update({
      where: { organizationId_id: { organizationId, id: leadId } },
      data: pendingAllocation(),
      select: leadSelect,
    });
    await tx.auditLog.create({
      data: { organizationId, userId, action: "lead.allocation_requested", entityType: "LEAD", entityId: leadId },
    });
    return updated;
  }, TRANSACTION_OPTIONS);

  await queueAllocation(organizationId, lead);
  return lead;
}

/**
 * Converts a lead into a customer: creates the customer AND marks the lead, or neither.
 *
 * Three layers prevent a second customer from the same lead:
 *  1. the row lock: a simultaneous second request waits for the first to commit;
 *  2. the status check, made after the lock, which then refuses the second request;
 *  3. the lead has a single convertedCustomerId column, so it can only ever point at one.
 */
export async function convertLead(tenant, userId, leadId) {
  const { organizationId, memberId } = tenant;
  const result = await prisma.$transaction(async (tx) => {
    const lead = await lockLead(tx, tenant, leadId);
    assertNotConverted(lead);
    if (lead.status === "LOST") {
      throw new AppError(409, "LEAD_LOST", "This lead is marked as lost. Reopen it before converting");
    }
    await assertWithinPlanLimit(tx, organizationId, "activeCustomers");
    await assertUniqueEmail(tx, { organizationId, model: "customer", email: lead.email });

    const customer = await tx.customer.create({
      data: {
        organizationId,
        createdByMemberId: memberId,
        name: lead.name,
        email: lead.email,
        phone: lead.phone,
        companyName: lead.companyName,
        notes: lead.description,
      },
      select: customerSelect,
    });
    const converted = await tx.lead.update({
      where: { organizationId_id: { organizationId, id: leadId } },
      data: { status: "CONVERTED", convertedCustomerId: customer.id, convertedAt: new Date() },
      select: leadSelect,
    });
    await tx.auditLog.createMany({
      data: [
        { organizationId, userId, action: "lead.converted", entityType: "LEAD", entityId: leadId, metadata: { customerId: customer.id } },
        { organizationId, userId, action: "customer.created", entityType: "CUSTOMER", entityId: customer.id, metadata: { fromLeadId: leadId } },
      ],
    });
    return { lead: converted, customer };
  }, TRANSACTION_OPTIONS);
  await invalidateDashboard(organizationId);
  return result;
}

export async function archiveLead(tenant, userId, leadId) {
  const { organizationId } = tenant;
  const result = await prisma.$transaction(async (tx) => {
    await lockLead(tx, tenant, leadId);
    const archivedAt = new Date();
    await tx.lead.update({ where: { organizationId_id: { organizationId, id: leadId } }, data: { archivedAt }, select: { id: true } });
    await tx.auditLog.create({
      data: { organizationId, userId, action: "lead.archived", entityType: "LEAD", entityId: leadId },
    });
    const cancelled = await cancelOpenTasks(tx, { organizationId, userId, leadId, reason: "lead.archived" });
    return { id: leadId, archivedAt, cancelled };
  }, TRANSACTION_OPTIONS);
  await removeCancelledReminders(result.cancelled);
  await invalidateDashboard(organizationId);
  return { id: result.id, archivedAt: result.archivedAt, cancelledTasks: result.cancelled.length };
}
