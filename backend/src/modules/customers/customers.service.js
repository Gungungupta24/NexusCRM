// Customer management (tenant-scoped). `tenant` is req.tenant, verified by requireTenant.
import { prisma } from "../../config/prisma.js";
import { assertContactKept, assertUniqueEmail } from "../../utils/contacts.js";
import { AppError } from "../../utils/AppError.js";
import { paginationMeta, pickChanges, searchWhere, toSkipTake } from "../../utils/listing.js";
import { assertWithinPlanLimit } from "../../utils/planLimits.js";
import { TRANSACTION_OPTIONS } from "../../utils/transaction.js";
import { invalidateDashboard } from "../dashboard/dashboard.cache.js";
import { OPEN_DEAL_STAGES } from "../deals/deals.stages.js";
import { cancelOpenTasks, removeCancelledReminders } from "../tasks/tasks.cascade.js";

export const customerSelect = {
  id: true,
  name: true,
  email: true,
  phone: true,
  companyName: true,
  address: true,
  status: true,
  notes: true,
  createdAt: true,
  updatedAt: true,
  createdBy: { select: { id: true, user: { select: { name: true } } } },
};

const noteSelect = {
  id: true,
  body: true,
  createdAt: true,
  author: { select: { id: true, user: { select: { name: true } } } },
};

const customerNotFound = () => AppError.notFound("Customer not found");

/**
 * The customers this member may see and edit. EVERY customer query goes through it.
 *  - ADMIN: all customers of the organization.
 *  - EMPLOYEE: customers they created, that came from a lead assigned to them, or that have
 *    a deal or a task assigned to them (a follow-up needs the contact details).
 * Archived customers are treated as deleted.
 */
export function customerScope({ organizationId, memberId, role }) {
  const scope = { organizationId, archivedAt: null };
  if (role === "ADMIN") return scope;
  return {
    ...scope,
    OR: [
      { createdByMemberId: memberId },
      { convertedFrom: { is: { assignedMemberId: memberId } } },
      { deals: { some: { assignedMemberId: memberId } } },
      { tasks: { some: { assignedMemberId: memberId } } },
    ],
  };
}

async function findCustomer(db, tenant, customerId, select = customerSelect) {
  const customer = await db.customer.findFirst({ where: { id: customerId, ...customerScope(tenant) }, select });
  if (!customer) throw customerNotFound();
  return customer;
}

/**
 * Locks a customer row until the transaction ends. Archiving a customer and opening a deal for
 * them both take this lock first, so an archived customer can never end up with an open deal.
 */
export async function lockCustomer(tx, organizationId, customerId) {
  await tx.$queryRaw`
    SELECT "id" FROM "Customer"
    WHERE "organizationId" = ${organizationId}::uuid AND "id" = ${customerId}::uuid
    FOR UPDATE`;
}

export async function listCustomers(tenant, { search, status, ...pagination }) {
  // AND, because the scope and the search each contain their own OR: merging the objects
  // would let one OR overwrite the other, and the search would bypass the access rule.
  const where = {
    AND: [customerScope(tenant), status ? { status } : {}, searchWhere(search, ["name", "email", "phone", "companyName"])],
  };
  const [customers, total] = await Promise.all([
    prisma.customer.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], // id breaks ties, so pages never overlap
      ...toSkipTake(pagination),
      select: customerSelect,
    }),
    prisma.customer.count({ where }),
  ]);
  return { customers, meta: paginationMeta(pagination, total) };
}

export function getCustomer(tenant, customerId) {
  return findCustomer(prisma, tenant, customerId);
}

export async function createCustomer(tenant, userId, input) {
  const { organizationId, memberId } = tenant;
  const result = await prisma.$transaction(async (tx) => {
    await assertWithinPlanLimit(tx, organizationId, "activeCustomers");
    await assertUniqueEmail(tx, { organizationId, model: "customer", email: input.email });
    const customer = await tx.customer.create({
      data: { ...input, organizationId, createdByMemberId: memberId },
      select: customerSelect,
    });
    await tx.auditLog.create({
      data: { organizationId, userId, action: "customer.created", entityType: "CUSTOMER", entityId: customer.id },
    });
    return customer;
  }, TRANSACTION_OPTIONS);
  await invalidateDashboard(organizationId);
  return result;
}

export function updateCustomer(tenant, userId, customerId, input) {
  const { organizationId } = tenant;
  return prisma.$transaction(async (tx) => {
    const current = await findCustomer(tx, tenant, customerId);
    const changes = pickChanges(current, input);
    if (Object.keys(changes).length === 0) return current;
    assertContactKept(current, changes);
    if (changes.email) await assertUniqueEmail(tx, { organizationId, model: "customer", email: changes.email, exceptId: customerId });

    const customer = await tx.customer.update({
      // archivedAt again: if it was archived since the read above, this is a 404.
      where: { organizationId_id: { organizationId, id: customerId }, archivedAt: null },
      data: changes,
      select: customerSelect,
    });
    await tx.auditLog.create({
      data: {
        organizationId,
        userId,
        action: "customer.updated",
        entityType: "CUSTOMER",
        entityId: customerId,
        // Field names only: personal data does not belong in the audit log.
        metadata: { changedFields: Object.keys(changes) },
      },
    });
    return customer;
  }, TRANSACTION_OPTIONS);
}

// "Delete" = archive. Notes, deals and the originating lead still reference the row.
// Open deals must be won, lost or deleted first; closed deals stay in the pipeline as history.
export async function archiveCustomer(tenant, userId, customerId) {
  const { organizationId } = tenant;
  const result = await prisma.$transaction(async (tx) => {
    await lockCustomer(tx, organizationId, customerId);
    const openDeals = await tx.deal.count({ where: { organizationId, customerId, stage: { in: OPEN_DEAL_STAGES } } });
    if (openDeals > 0) {
      throw new AppError(409, "CUSTOMER_HAS_OPEN_DEALS", "This customer has open deals. Mark them as won or lost first", { openDeals });
    }
    const archivedAt = new Date();
    // One conditional UPDATE: of two simultaneous requests only one matches a row.
    const { count } = await tx.customer.updateMany({
      where: { id: customerId, ...customerScope(tenant) },
      data: { archivedAt },
    });
    if (count === 0) throw customerNotFound();
    await tx.auditLog.create({
      data: { organizationId, userId, action: "customer.archived", entityType: "CUSTOMER", entityId: customerId },
    });
    const cancelled = await cancelOpenTasks(tx, { organizationId, userId, customerId, reason: "customer.archived" });
    return { id: customerId, archivedAt, cancelled };
  }, TRANSACTION_OPTIONS);
  await removeCancelledReminders(result.cancelled);
  await invalidateDashboard(organizationId);
  return { id: result.id, archivedAt: result.archivedAt, cancelledTasks: result.cancelled.length };
}

// ── Interaction notes ───────────────────────────────────────────────────────────

export async function listNotes(tenant, customerId, pagination) {
  await findCustomer(prisma, tenant, customerId, { id: true }); // access check
  const where = { organizationId: tenant.organizationId, customerId };
  const [notes, total] = await Promise.all([
    prisma.customerNote.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...toSkipTake(pagination),
      select: noteSelect,
    }),
    prisma.customerNote.count({ where }),
  ]);
  return { notes, meta: paginationMeta(pagination, total) };
}

export async function addNote(tenant, customerId, body) {
  await findCustomer(prisma, tenant, customerId, { id: true });
  // The note itself records who wrote what and when, so it needs no extra audit entry.
  return prisma.customerNote.create({
    data: { organizationId: tenant.organizationId, customerId, authorMemberId: tenant.memberId, body },
    select: noteSelect,
  });
}
