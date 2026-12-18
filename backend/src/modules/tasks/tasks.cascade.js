// What happens to tasks when the customer or lead they are about changes.
//
// Rules (decided on Day 9):
//  - Archiving a customer or lead cancels its open tasks: an archived record has no open tasks.
//  - Reassigning a lead moves the previous employee's open tasks on it to the new assignee
//    (unassigning: to the admin who did it). Tasks of other people stay where they are.
//
// Lock order everywhere: the customer or lead row first, then task rows. Archiving and
// reassigning hold the record's row lock (FOR UPDATE); creating, reassigning or reopening a
// task takes a shared lock on the same row (FOR SHARE), so it waits for them instead of
// slipping past.
import { removeReminder } from "../../queues/reminders.queue.js";
import { notify } from "../notifications/notifications.service.js";
import { OPEN_TASK_STATUSES } from "./tasks.scope.js";

/** Shared lock on the record a task is about (any number of task changes may hold it at once). */
export async function lockTaskRecord(tx, organizationId, { customerId = null, leadId = null }) {
  if (customerId) {
    await tx.$queryRaw`SELECT "id" FROM "Customer" WHERE "organizationId" = ${organizationId}::uuid AND "id" = ${customerId}::uuid FOR SHARE`;
  }
  if (leadId) {
    await tx.$queryRaw`SELECT "id" FROM "Lead" WHERE "organizationId" = ${organizationId}::uuid AND "id" = ${leadId}::uuid FOR SHARE`;
  }
}

// Locks the open tasks of one customer or lead (optionally only one person's), in id order.
function lockOpenTasks(tx, organizationId, { customerId = null, leadId = null, assignedMemberId = null }) {
  return tx.$queryRaw`
    SELECT "id", "title", "status"::text AS "status", "assignedMemberId",
           "reminderAt", "reminderSentAt", "reminderVersion"
    FROM "Task"
    WHERE "organizationId" = ${organizationId}::uuid
      AND "status"::text = ANY(${OPEN_TASK_STATUSES}::text[])
      AND (${customerId}::uuid IS NULL OR "customerId" = ${customerId}::uuid)
      AND (${leadId}::uuid IS NULL OR "leadId" = ${leadId}::uuid)
      AND (${assignedMemberId}::uuid IS NULL OR "assignedMemberId" = ${assignedMemberId}::uuid)
    ORDER BY "id"
    FOR UPDATE`;
}

/**
 * Cancels the open tasks of an archived customer or lead, inside the archiving transaction.
 * The new reminderVersion makes every queued reminder worthless; call
 * removeCancelledReminders() after the commit to tidy up the queue.
 */
export async function cancelOpenTasks(tx, { organizationId, userId, customerId, leadId, reason }) {
  const tasks = await lockOpenTasks(tx, organizationId, { customerId, leadId });
  if (tasks.length === 0) return [];
  await tx.task.updateMany({
    where: { organizationId, id: { in: tasks.map((task) => task.id) } },
    data: { status: "CANCELLED", completedAt: null, reminderVersion: { increment: 1 } },
  });
  await tx.auditLog.createMany({
    data: tasks.map((task) => ({
      organizationId,
      userId,
      action: "task.updated",
      entityType: "TASK",
      entityId: task.id,
      metadata: { changedFields: ["status"], status: { from: task.status, to: "CANCELLED" }, reason },
    })),
  });
  return tasks;
}

/** After the commit: removes the queued reminders of cancelled tasks (best effort). */
export async function removeCancelledReminders(tasks) {
  await Promise.all(
    tasks.filter((task) => task.reminderAt && !task.reminderSentAt).map((task) => removeReminder(task.id, task.reminderVersion)),
  );
}

/**
 * Inside the lead's reassignment transaction (the lead row is already locked): the previous
 * employee's open tasks on this lead go to the new assignee, or to the acting admin if the lead
 * is now unassigned. Reminders need no change: the worker reads the assignee when it sends.
 */
export async function moveOpenLeadTasks(tx, tenant, { userId, leadId, fromMemberId, toMemberId }) {
  if (!fromMemberId) return [];
  const targetId = toMemberId ?? tenant.memberId;
  if (targetId === fromMemberId) return [];
  const { organizationId } = tenant;

  const tasks = await lockOpenTasks(tx, organizationId, { leadId, assignedMemberId: fromMemberId });
  if (tasks.length === 0) return [];
  await tx.task.updateMany({ where: { organizationId, id: { in: tasks.map((task) => task.id) } }, data: { assignedMemberId: targetId } });
  await tx.auditLog.createMany({
    data: tasks.map((task) => ({
      organizationId,
      userId,
      action: "task.updated",
      entityType: "TASK",
      entityId: task.id,
      metadata: { changedFields: ["assignedMemberId"], assignedMemberId: { from: fromMemberId, to: targetId }, reason: "lead.assigned" },
    })),
  });
  // People don't need to be told what they did themselves.
  if (targetId !== tenant.memberId) {
    for (const task of tasks) {
      await notify(tx, {
        organizationId,
        memberId: targetId,
        type: "TASK_ASSIGNED",
        title: "New task assigned to you",
        message: task.title,
        relatedEntityType: "TASK",
        relatedEntityId: task.id,
      });
    }
  }
  return tasks;
}
