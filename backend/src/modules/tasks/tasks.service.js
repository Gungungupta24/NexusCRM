// Follow-up tasks (tenant-scoped). The reminder itself is sent by reminders.service.js.
import { prisma } from "../../config/prisma.js";
import { hasProAccess } from "../../config/plans.js";
import { removeReminder, scheduleReminder } from "../../queues/reminders.queue.js";
import { AppError } from "../../utils/AppError.js";
import { paginationMeta, pickChanges, searchWhere, toSkipTake } from "../../utils/listing.js";
import { TRANSACTION_OPTIONS } from "../../utils/transaction.js";
import { customerScope } from "../customers/customers.service.js";
import { invalidateDashboard } from "../dashboard/dashboard.cache.js";
import { leadScope } from "../leads/leads.service.js";
import { assertAssignable } from "../members/members.service.js";
import { notify } from "../notifications/notifications.service.js";
import { lockTaskRecord } from "./tasks.cascade.js";
import { isOpenTask, openTask, overdueTask, taskScope } from "./tasks.scope.js";

const taskSelect = {
  id: true,
  organizationId: true,
  title: true,
  description: true,
  status: true,
  dueDate: true,
  reminderAt: true,
  reminderVersion: true,
  reminderSentAt: true,
  completedAt: true,
  createdAt: true,
  updatedAt: true,
  customer: { select: { id: true, name: true, archivedAt: true } },
  lead: { select: { id: true, name: true, archivedAt: true, assignedMemberId: true } },
  assignedMember: { select: { id: true, isActive: true, user: { select: { name: true } } } },
  createdBy: { select: { id: true, user: { select: { name: true } } } },
};

// What the API returns. The version is internal bookkeeping between the API and the worker.
function toTask({ organizationId: _organizationId, reminderVersion: _version, lead, ...task }) {
  return { ...task, lead: lead && { id: lead.id, name: lead.name, archivedAt: lead.archivedAt } };
}

const taskNotFound = () => AppError.notFound("Task not found");

async function findTask(db, tenant, taskId) {
  const task = await db.task.findFirst({ where: { id: taskId, ...taskScope(tenant) }, select: taskSelect });
  if (!task) throw taskNotFound();
  return task;
}

// Every change locks the task's row first (see lockLead). The reminder worker takes the same
// lock, so "completed" and "reminder sent" can't happen at the same moment.
async function lockTask(tx, tenant, taskId) {
  await tx.$queryRaw`
    SELECT "id" FROM "Task"
    WHERE "organizationId" = ${tenant.organizationId}::uuid AND "id" = ${taskId}::uuid
    FOR UPDATE`;
  return findTask(tx, tenant, taskId);
}

async function assertRemindersAllowed(tx, organizationId) {
  const subscription = await tx.subscription.findUnique({ where: { organizationId }, select: { plan: true, expiresAt: true } });
  if (!hasProAccess(subscription)) throw new AppError(403, "PRO_REQUIRED", "Automatic reminders require the Pro plan");
}

function assertReminderBeforeDue(reminderAt, dueDate) {
  if (reminderAt && reminderAt > dueDate) {
    throw new AppError(400, "REMINDER_AFTER_DUE_DATE", "The reminder must not be later than the due date");
  }
}

/**
 * The assignee must be active and able to open the record the task is about. A customer opens
 * through the task itself (see customerScope). A lead belongs to one employee, so a task about
 * it can go only to that employee or to an admin.
 */
async function assertCanWorkOn(tx, organizationId, memberId, lead) {
  const member = await assertAssignable(tx, organizationId, memberId);
  if (lead && member.role !== "ADMIN" && lead.assignedMemberId !== memberId) {
    throw new AppError(400, "INVALID_ASSIGNEE", "This lead is assigned to someone else. Assign the lead to this employee first");
  }
}

// People don't need to be told what they did themselves.
async function notifyAssignee(tx, tenant, task) {
  const memberId = task.assignedMember.id;
  if (memberId === tenant.memberId || !isOpenTask(task.status)) return;
  await notify(tx, {
    organizationId: tenant.organizationId,
    memberId,
    type: "TASK_ASSIGNED",
    title: "New task assigned to you",
    message: task.title,
    relatedEntityType: "TASK",
    relatedEntityId: task.id,
  });
}

// Whether a job should be waiting for this task.
const needsReminder = (task) => Boolean(task.reminderAt) && !task.reminderSentAt && isOpenTask(task.status);

export async function listTasks(tenant, { page, pageSize, search, status, ...filters }) {
  const statusWhere = status === "OPEN" ? openTask() : status === "OVERDUE" ? overdueTask() : { status };
  const where = { AND: [taskScope(tenant), filters, statusWhere, searchWhere(search, ["title"])] };
  // Work to do: most urgent first. Everything else: latest first.
  const direction = ["OPEN", "OVERDUE", "PENDING", "IN_PROGRESS"].includes(status) ? "asc" : "desc";
  const [tasks, total] = await Promise.all([
    prisma.task.findMany({
      where,
      orderBy: [{ dueDate: direction }, { id: direction }],
      ...toSkipTake({ page, pageSize }),
      select: taskSelect,
    }),
    prisma.task.count({ where }),
  ]);
  return { tasks: tasks.map(toTask), meta: paginationMeta({ page, pageSize }, total) };
}

export async function getTask(tenant, taskId) {
  return toTask(await findTask(prisma, tenant, taskId));
}

export async function createTask(tenant, userId, { assignedMemberId, customerId, leadId, ...input }) {
  const { organizationId, memberId, role } = tenant;
  const assigneeId = assignedMemberId ?? memberId; // default: whoever creates it
  if (role !== "ADMIN" && assigneeId !== memberId) {
    throw AppError.forbidden("Employees can only create tasks for themselves");
  }
  assertReminderBeforeDue(input.reminderAt, input.dueDate);

  const task = await prisma.$transaction(async (tx) => {
    if (input.reminderAt) await assertRemindersAllowed(tx, organizationId);
    // Waits for an archive or reassignment of the record in progress (see tasks.cascade.js).
    await lockTaskRecord(tx, organizationId, { customerId, leadId });
    if (customerId && !(await tx.customer.findFirst({ where: { AND: [{ id: customerId }, customerScope(tenant)] }, select: { id: true } }))) {
      throw new AppError(400, "INVALID_CUSTOMER", "Choose one of your customers");
    }
    const lead = leadId
      ? await tx.lead.findFirst({ where: { AND: [{ id: leadId }, leadScope(tenant)] }, select: { assignedMemberId: true } })
      : null;
    if (leadId && !lead) throw new AppError(400, "INVALID_LEAD", "Choose one of your leads");
    if (assigneeId !== memberId) await assertCanWorkOn(tx, organizationId, assigneeId, lead);

    const created = await tx.task.create({
      data: { ...input, organizationId, customerId, leadId, assignedMemberId: assigneeId, createdByMemberId: memberId },
      select: taskSelect,
    });
    await tx.auditLog.create({
      data: {
        organizationId,
        userId,
        action: "task.created",
        entityType: "TASK",
        entityId: created.id,
        metadata: { assignedMemberId: assigneeId, ...(customerId ? { customerId } : {}), ...(leadId ? { leadId } : {}) },
      },
    });
    await notifyAssignee(tx, tenant, created);
    return created;
  }, TRANSACTION_OPTIONS);

  // After the commit: the worker must be able to see the task.
  if (needsReminder(task)) await scheduleReminder(task);
  await invalidateDashboard(organizationId);
  return toTask(task);
}

export async function updateTask(tenant, userId, taskId, input) {
  const { organizationId, role } = tenant;
  if (role !== "ADMIN" && input.assignedMemberId !== undefined) {
    throw AppError.forbidden("Only admins can assign a task to someone else");
  }

  const { before, after } = await prisma.$transaction(async (tx) => {
    // Reassigning and reopening depend on the customer or lead: lock it BEFORE the task (lock
    // order of tasks.cascade.js). A task keeps its link, so reading it unlocked is safe.
    if (input.assignedMemberId !== undefined || (input.status && isOpenTask(input.status))) {
      const links = await tx.task.findFirst({ where: { id: taskId, ...taskScope(tenant) }, select: { customerId: true, leadId: true } });
      if (!links) throw taskNotFound();
      await lockTaskRecord(tx, organizationId, links);
    }
    const current = await lockTask(tx, tenant, taskId);
    const previousMemberId = current.assignedMember.id;
    const changes = pickChanges({ ...current, assignedMemberId: previousMemberId }, input);
    if (Object.keys(changes).length === 0) return { before: current, after: current };

    const reminderChanged = changes.reminderAt !== undefined;
    if (changes.reminderAt) await assertRemindersAllowed(tx, organizationId);
    if (reminderChanged || changes.dueDate) {
      const reminderAt = reminderChanged ? changes.reminderAt : current.reminderAt;
      // A reminder that was already sent doesn't restrict the due date any more.
      if (reminderChanged || !current.reminderSentAt) assertReminderBeforeDue(reminderAt, changes.dueDate ?? current.dueDate);
    }
    if (changes.assignedMemberId) await assertCanWorkOn(tx, organizationId, changes.assignedMemberId, current.lead);

    const data = { ...changes };
    if (changes.status) data.completedAt = changes.status === "COMPLETED" ? new Date() : null;

    const closes = changes.status && isOpenTask(current.status) && !isOpenTask(changes.status);
    const reopens = changes.status && !isOpenTask(current.status) && isOpenTask(changes.status);
    // An archived customer or lead has no open tasks (archiving cancels them).
    if (reopens && (current.customer?.archivedAt || current.lead?.archivedAt)) {
      const record = current.customer?.archivedAt ? "customer" : "lead";
      throw new AppError(409, "RECORD_ARCHIVED", `This task is about an archived ${record}, so it can't be reopened`);
    }
    if (reminderChanged) data.reminderSentAt = null; // a new time is a new reminder
    // A reminder time that passed while the task was closed is dropped, not sent late.
    else if (reopens && !current.reminderSentAt && current.reminderAt && current.reminderAt <= new Date()) data.reminderAt = null;
    // A new version makes every job queued so far worthless, even one we can't remove.
    if (reminderChanged || closes || reopens) data.reminderVersion = { increment: 1 };

    const updated = await tx.task.update({
      where: { organizationId_id: { organizationId, id: taskId } },
      data,
      select: taskSelect,
    });
    await tx.auditLog.create({
      data: {
        organizationId,
        userId,
        action: "task.updated",
        entityType: "TASK",
        entityId: taskId,
        metadata: {
          changedFields: Object.keys(changes),
          ...(changes.status ? { status: { from: current.status, to: changes.status } } : {}),
          ...(changes.assignedMemberId ? { assignedMemberId: { from: previousMemberId, to: changes.assignedMemberId } } : {}),
        },
      },
    });
    if (changes.assignedMemberId) await notifyAssignee(tx, tenant, updated);
    return { before: current, after: updated };
  }, TRANSACTION_OPTIONS);

  if (after !== before) {
    if (after.reminderVersion !== before.reminderVersion) {
      if (needsReminder(before)) await removeReminder(taskId, before.reminderVersion);
      if (needsReminder(after)) await scheduleReminder(after);
    }
    await invalidateDashboard(organizationId);
  }
  return toTask(after);
}

// A real delete: nothing references tasks. The audit log keeps the trace.
export async function deleteTask(tenant, userId, taskId) {
  const { organizationId } = tenant;
  const task = await prisma.$transaction(async (tx) => {
    const current = await lockTask(tx, tenant, taskId);
    await tx.task.delete({ where: { organizationId_id: { organizationId, id: taskId } }, select: { id: true } });
    await tx.auditLog.create({
      data: { organizationId, userId, action: "task.deleted", entityType: "TASK", entityId: taskId, metadata: { status: current.status } },
    });
    return current;
  }, TRANSACTION_OPTIONS);
  if (needsReminder(task)) await removeReminder(taskId, task.reminderVersion);
  await invalidateDashboard(organizationId);
  return { id: taskId };
}
