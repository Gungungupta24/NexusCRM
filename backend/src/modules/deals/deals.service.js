// Sales pipeline (tenant-scoped): deals, stage changes, the Kanban board and deal history.
import { prisma } from "../../config/prisma.js";
import { DealStage } from "../../generated/prisma/client.ts";
import { AppError } from "../../utils/AppError.js";
import { paginationMeta, pickChanges, searchWhere, toSkipTake } from "../../utils/listing.js";
import { TRANSACTION_OPTIONS } from "../../utils/transaction.js";
import { customerScope, lockCustomer } from "../customers/customers.service.js";
import { invalidateDashboard } from "../dashboard/dashboard.cache.js";
import { assertAssignable } from "../members/members.service.js";
import { isOpenStage } from "./deals.stages.js";

// Won and lost columns grow forever, so each column returns only its first cards.
// The count and total of a column always cover ALL its deals.
const BOARD_COLUMN_SIZE = 50;

const dealSelect = {
  id: true,
  title: true,
  description: true,
  amount: true,
  stage: true,
  expectedClosingDate: true,
  closedAt: true,
  createdAt: true,
  updatedAt: true,
  customer: { select: { id: true, name: true, companyName: true, archivedAt: true } },
  assignedMember: { select: { id: true, isActive: true, user: { select: { name: true } } } },
  createdBy: { select: { id: true, user: { select: { name: true } } } },
};

const toMoney = (decimal) => (decimal ? decimal.toFixed(2) : "0.00");

// What the API returns: money as "45000.00" and the closing date as "YYYY-MM-DD". A full
// timestamp (midnight UTC) would show the previous day to users west of Greenwich.
const toDeal = (row) => ({
  ...row,
  amount: toMoney(row.amount),
  expectedClosingDate: row.expectedClosingDate?.toISOString().slice(0, 10) ?? null,
});

const toDateColumn = (day) => (day ? new Date(`${day}T00:00:00.000Z`) : day); // keeps null and undefined

const dealNotFound = () => AppError.notFound("Deal not found");

// ADMIN: every deal of the organization. EMPLOYEE: only deals assigned to them.
export function dealScope({ organizationId, memberId, role }) {
  return { organizationId, ...(role === "ADMIN" ? {} : { assignedMemberId: memberId }) };
}

async function findDeal(db, tenant, dealId) {
  const deal = await db.deal.findFirst({ where: { id: dealId, ...dealScope(tenant) }, select: dealSelect });
  if (!deal) throw dealNotFound();
  return toDeal(deal);
}

// Every change locks the deal's row first (see lockLead): simultaneous changes run one after
// the other, so the history records the stage a deal really came from.
async function lockDeal(tx, tenant, dealId) {
  await tx.$queryRaw`
    SELECT "id" FROM "Deal"
    WHERE "organizationId" = ${tenant.organizationId}::uuid AND "id" = ${dealId}::uuid
    FOR UPDATE`;
  return findDeal(tx, tenant, dealId);
}

// AND, because the search contains an OR that must not replace anything in the scope.
const dealWhere = (tenant, { search, ...filters }) => ({
  AND: [
    dealScope(tenant),
    filters, // undefined values mean "no filter"
    search ? { OR: [searchWhere(search, ["title"]), { customer: searchWhere(search, ["name", "companyName"]) }] } : {},
  ],
});

export async function listDeals(tenant, { page, pageSize, ...filters }) {
  const where = dealWhere(tenant, filters);
  const [deals, total] = await Promise.all([
    prisma.deal.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...toSkipTake({ page, pageSize }),
      select: dealSelect,
    }),
    prisma.deal.count({ where }),
  ]);
  return { deals: deals.map(toDeal), meta: paginationMeta({ page, pageSize }, total) };
}

/**
 * The Kanban board: one column per stage with its count, total value and first cards.
 * PostgreSQL adds up the totals (exact decimals, all rows). The frontend keeps the same card
 * order when it moves a card: see compareDeals in features/deals/deals.js.
 */
export async function getBoard(tenant, filters) {
  const where = dealWhere(tenant, filters);
  const stages = Object.keys(DealStage);
  const [groups, ...cards] = await Promise.all([
    prisma.deal.groupBy({ by: ["stage"], where, _count: { _all: true }, _sum: { amount: true } }),
    ...stages.map((stage) =>
      prisma.deal.findMany({
        where: { AND: [where, { stage }] },
        orderBy: isOpenStage(stage)
          ? [{ expectedClosingDate: { sort: "asc", nulls: "last" } }, { id: "desc" }] // closing soonest first
          : [{ closedAt: { sort: "desc", nulls: "last" } }, { id: "desc" }], // most recently closed first
        take: BOARD_COLUMN_SIZE,
        select: dealSelect,
      }),
    ),
  ]);

  return stages.map((stage, index) => {
    const group = groups.find((item) => item.stage === stage);
    return {
      stage,
      count: group?._count._all ?? 0,
      totalAmount: toMoney(group?._sum.amount),
      deals: cards[index].map(toDeal),
    };
  });
}

export function getDeal(tenant, dealId) {
  return findDeal(prisma, tenant, dealId);
}

export async function createDeal(tenant, userId, { assignedMemberId, customerId, expectedClosingDate, ...input }) {
  const { organizationId, memberId, role } = tenant;
  const assigneeId = assignedMemberId ?? memberId; // default: whoever creates it
  if (role !== "ADMIN" && assigneeId !== memberId) {
    throw AppError.forbidden("Employees can only create deals for themselves");
  }

  const result = await prisma.$transaction(async (tx) => {
    // The lock stops the customer from being archived between this check and the insert.
    await lockCustomer(tx, organizationId, customerId);
    const customer = await tx.customer.findFirst({ where: { id: customerId, ...customerScope(tenant) }, select: { id: true } });
    if (!customer) throw new AppError(400, "INVALID_CUSTOMER", "Choose one of your customers");
    if (assigneeId !== memberId) await assertAssignable(tx, organizationId, assigneeId);

    const deal = await tx.deal.create({
      data: {
        ...input,
        expectedClosingDate: toDateColumn(expectedClosingDate),
        organizationId,
        customerId,
        assignedMemberId: assigneeId,
        createdByMemberId: memberId,
      },
      select: dealSelect,
    });
    await tx.auditLog.create({
      data: {
        organizationId,
        userId,
        action: "deal.created",
        entityType: "DEAL",
        entityId: deal.id,
        metadata: { customerId, assignedMemberId: assigneeId, amount: toMoney(deal.amount) },
      },
    });
    return toDeal(deal);
  }, TRANSACTION_OPTIONS);
  await invalidateDashboard(organizationId);
  return result;
}

export async function updateDeal(tenant, userId, dealId, input) {
  const { organizationId, role } = tenant;
  if (role !== "ADMIN" && input.assignedMemberId !== undefined) {
    throw AppError.forbidden("Only admins can assign a deal to someone else");
  }

  const result = await prisma.$transaction(async (tx) => {
    const current = await lockDeal(tx, tenant, dealId);
    const previousMemberId = current.assignedMember.id;
    const changes = pickChanges({ ...current, assignedMemberId: previousMemberId }, input);
    if (Object.keys(changes).length === 0) return current;
    if (changes.assignedMemberId) await assertAssignable(tx, organizationId, changes.assignedMemberId);

    const deal = await tx.deal.update({
      where: { organizationId_id: { organizationId, id: dealId } },
      data: { ...changes, expectedClosingDate: toDateColumn(changes.expectedClosingDate) },
      select: dealSelect,
    });

    const entry = { organizationId, userId, entityType: "DEAL", entityId: dealId };
    const changedFields = Object.keys(changes).filter((field) => field !== "assignedMemberId");
    const entries = [];
    if (changedFields.length > 0) {
      entries.push({
        ...entry,
        action: "deal.updated",
        metadata: { changedFields, ...(changes.amount ? { amount: { from: current.amount, to: changes.amount } } : {}) },
      });
    }
    if (changes.assignedMemberId) {
      entries.push({ ...entry, action: "deal.assigned", metadata: { from: previousMemberId, to: changes.assignedMemberId } });
    }
    await tx.auditLog.createMany({ data: entries });
    return toDeal(deal);
  }, TRANSACTION_OPTIONS);
  await invalidateDashboard(organizationId);
  return result;
}

/**
 * Moves a deal to another stage. `closedAt` follows the stage: set on WON and LOST, cleared
 * when the deal is reopened. Any move is allowed, because real sales skip steps and go back.
 */
export async function moveDeal(tenant, userId, dealId, stage) {
  const { organizationId } = tenant;
  const result = await prisma.$transaction(async (tx) => {
    const current = await lockDeal(tx, tenant, dealId);
    if (current.stage === stage) return current; // repeated request: nothing to change or record

    if (isOpenStage(stage) && !isOpenStage(current.stage)) {
      // Reopening: an archived customer must not get open deals again.
      await lockCustomer(tx, organizationId, current.customer.id);
      const customer = await tx.customer.findFirst({
        where: { id: current.customer.id, organizationId, archivedAt: null },
        select: { id: true },
      });
      if (!customer) {
        throw new AppError(409, "CUSTOMER_ARCHIVED", "This deal can't be reopened because its customer is archived");
      }
    }

    const deal = await tx.deal.update({
      where: { organizationId_id: { organizationId, id: dealId } },
      data: { stage, closedAt: isOpenStage(stage) ? null : new Date() },
      select: dealSelect,
    });
    await tx.auditLog.create({
      data: {
        organizationId,
        userId,
        action: "deal.stage_changed",
        entityType: "DEAL",
        entityId: dealId,
        metadata: { from: current.stage, to: stage },
      },
    });
    return toDeal(deal);
  }, TRANSACTION_OPTIONS);
  await invalidateDashboard(organizationId);
  return result;
}

// A real delete: nothing references deals. The audit log keeps the trace.
export async function deleteDeal(tenant, userId, dealId) {
  const { organizationId } = tenant;
  await prisma.$transaction(async (tx) => {
    const { stage, amount } = await lockDeal(tx, tenant, dealId);
    await tx.deal.delete({ where: { organizationId_id: { organizationId, id: dealId } }, select: { id: true } });
    await tx.auditLog.create({
      data: { organizationId, userId, action: "deal.deleted", entityType: "DEAL", entityId: dealId, metadata: { stage, amount } },
    });
  }, TRANSACTION_OPTIONS);
  await invalidateDashboard(organizationId);
  return { id: dealId };
}

// The history of one deal, read from the audit log, newest first.
export async function listActivity(tenant, dealId, pagination) {
  await findDeal(prisma, tenant, dealId); // access check
  const { organizationId } = tenant;
  const where = { organizationId, entityType: "DEAL", entityId: dealId };
  const [entries, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...toSkipTake(pagination),
      select: { id: true, action: true, metadata: true, createdAt: true, user: { select: { name: true } } },
    }),
    prisma.auditLog.count({ where }),
  ]);

  // Assignments are stored as member ids; look the names up in one query.
  const assignments = entries.filter((entry) => entry.action === "deal.assigned");
  const memberIds = assignments.flatMap(({ metadata }) => [metadata.from, metadata.to]);
  const members = memberIds.length
    ? await prisma.organizationMember.findMany({
        where: { organizationId, id: { in: memberIds } },
        select: { id: true, user: { select: { name: true } } },
      })
    : [];
  const nameOf = (id) => members.find((member) => member.id === id)?.user.name ?? null;

  const activity = entries.map(({ user, metadata, ...entry }) => ({
    ...entry,
    actorName: user?.name ?? null,
    details: entry.action === "deal.assigned" ? { from: nameOf(metadata.from), to: nameOf(metadata.to) } : metadata,
  }));
  return { activity, meta: paginationMeta(pagination, total) };
}
