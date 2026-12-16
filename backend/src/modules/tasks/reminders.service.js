// Sends the reminder of a task: an in-app notification, plus an email if SMTP is configured.
// Runs in the worker when a delayed job becomes due.
import { emailEnabled, sendEmail } from "../../config/mailer.js";
import { env } from "../../config/env.js";
import { hasProAccess } from "../../config/plans.js";
import { prisma } from "../../config/prisma.js";
import { scheduleReminder } from "../../queues/reminders.queue.js";
import { TRANSACTION_OPTIONS } from "../../utils/transaction.js";
import { notify } from "../notifications/notifications.service.js";
import { isOpenTask, openTask } from "./tasks.scope.js";

/**
 * Creates the notification, at most once per reminder version. Three things prevent duplicates:
 * the row lock, reminderSentAt, and the unique deduplicationKey in the database.
 */
async function createReminderNotification({ organizationId, taskId, version }) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT "id" FROM "Task"
      WHERE "organizationId" = ${organizationId}::uuid AND "id" = ${taskId}::uuid
      FOR UPDATE`;
    const task = await tx.task.findUnique({
      where: { organizationId_id: { organizationId, id: taskId } },
      select: {
        title: true,
        status: true,
        dueDate: true,
        reminderVersion: true,
        reminderSentAt: true,
        customer: { select: { name: true } },
        lead: { select: { name: true } },
        assignedMember: { select: { id: true, isActive: true, user: { select: { name: true, email: true } } } },
        organization: { select: { name: true, subscription: { select: { plan: true, expiresAt: true } } } },
      },
    });

    // Things may have changed while the job was waiting, possibly for months.
    if (!task) return { outcome: "TASK_DELETED" };
    if (task.reminderVersion !== version || !isOpenTask(task.status)) return { outcome: "OUTDATED" };
    if (!hasProAccess(task.organization.subscription)) return { outcome: "PRO_EXPIRED" };
    if (!task.assignedMember.isActive) return { outcome: "ASSIGNEE_INACTIVE" };
    // An earlier attempt created the notification, but its email failed: only the email is left.
    if (task.reminderSentAt) return { outcome: "SENT", task };

    const about = task.customer ?? task.lead;
    await notify(tx, {
      organizationId,
      memberId: task.assignedMember.id,
      type: "TASK_REMINDER",
      title: "Task reminder",
      message: about ? `${task.title} (${about.name})` : task.title,
      relatedEntityType: "TASK",
      relatedEntityId: taskId,
      deduplicationKey: `task-reminder:${taskId}:v${version}`,
    });
    await tx.task.update({
      where: { organizationId_id: { organizationId, id: taskId } },
      data: { reminderSentAt: new Date() },
      select: { id: true },
    });
    return { outcome: "SENT", task };
  }, TRANSACTION_OPTIONS);
}

// We don't know the recipient's time zone, so the email says explicitly that it is UTC.
const utcFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeStyle: "short", timeZone: "UTC" });

function reminderEmail({ organizationId, taskId }, task) {
  const about = task.customer ?? task.lead;
  return {
    to: task.assignedMember.user.email,
    subject: `Reminder: ${task.title}`,
    text: [
      `Hello ${task.assignedMember.user.name},`,
      "",
      "this is a reminder for your task:",
      "",
      task.title,
      ...(about ? [`${task.customer ? "Customer" : "Lead"}: ${about.name}`] : []),
      `Due: ${utcFormat.format(task.dueDate)} UTC`,
      "",
      `Open the task: ${new URL(`/app/${organizationId}/tasks?task=${taskId}`, env.APP_URL)}`,
      "",
      `You received this email because the task is assigned to you in ${task.organization.name} on NexusCRM.`,
    ].join("\n"),
  };
}

/**
 * Processes one reminder job. If the email fails, the thrown error makes BullMQ retry the job;
 * the next attempt checks the task again, skips the existing notification and sends the email.
 */
export async function processReminder(job) {
  const { outcome, task } = await createReminderNotification(job);
  if (outcome !== "SENT") return { outcome };
  if (emailEnabled) await sendEmail(reminderEmail(job, task));
  return { outcome, emailed: emailEnabled };
}

const LOOK_AHEAD_MS = 20 * 60 * 1000; // longer than the 15 minutes between two runs
const MAX_DELAY_MS = 24 * 60 * 60 * 1000; // a reminder that is later than this helps nobody
const SWEEP_SIZE = 200;

/**
 * Safety net: queues reminders that are due soon (or were missed) again, in case their job was
 * never added or got lost. Existing jobs have the same id, so nothing is queued twice.
 * System job, so it looks at all organizations; every job carries its own organizationId.
 */
export async function reconcileReminders(now = new Date()) {
  const tasks = await prisma.task.findMany({
    where: {
      ...openTask(),
      reminderSentAt: null,
      reminderAt: { gte: new Date(now.getTime() - MAX_DELAY_MS), lte: new Date(now.getTime() + LOOK_AHEAD_MS) },
      assignedMember: { isActive: true },
      organization: { subscription: { plan: "PRO", expiresAt: { gt: now } } },
    },
    orderBy: { reminderAt: "asc" },
    take: SWEEP_SIZE,
    select: { id: true, organizationId: true, reminderAt: true, reminderVersion: true },
  });
  let queued = 0;
  for (const task of tasks) {
    if (!(await scheduleReminder(task))) break; // Redis is down: the next run tries again
    queued += 1;
  }
  return { found: tasks.length, queued };
}
