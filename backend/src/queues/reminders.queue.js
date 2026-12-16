// Producer side of the `follow-up-reminders` queue. Each reminder is a DELAYED job: Redis holds
// it until the reminder time, then src/workers/reminders.worker.js processes it.
//
// The job is only an alarm clock. PostgreSQL (Task.reminderAt, reminderVersion, reminderSentAt)
// is the source of truth, and the worker checks it before it tells anybody anything.
import { addUniqueJob, createLazyQueue, withTimeout } from "./queue.js";

export const REMINDERS_QUEUE = "follow-up-reminders";
export const REMIND_JOB = "remind";
export const RECONCILE_REMINDERS_JOB = "reconcile";

const lazyQueue = createLazyQueue(REMINDERS_QUEUE, {
  // Finished jobs keep their id for an hour, so a late duplicate is ignored instead of
  // sending the email a second time.
  removeOnComplete: { age: 60 * 60, count: 1_000 },
});
export const getRemindersQueue = lazyQueue.get;
export const closeRemindersQueue = lazyQueue.close;

// One job per task AND version: a rescheduled reminder is a different job.
const jobIdFor = (taskId, version) => `${taskId}-${version}`;

/**
 * Queues the reminder a task currently has. Returns false instead of throwing when Redis is
 * down: reconciliation queues it again before it is due.
 */
export async function scheduleReminder({ id: taskId, organizationId, reminderAt, reminderVersion: version }) {
  try {
    await withTimeout(
      addUniqueJob(getRemindersQueue(), REMIND_JOB, { organizationId, taskId, version }, {
        jobId: jobIdFor(taskId, version),
        delay: Math.max(0, reminderAt.getTime() - Date.now()),
      }),
    );
    return true;
  } catch (error) {
    console.error(`[reminders] could not queue the reminder of task ${taskId}: ${error.message}`);
    return false;
  }
}

/**
 * Removes the job of an outdated reminder. Only tidying up: if it fails (Redis down, or the job
 * is running right now), the worker still ignores the job because its version is outdated.
 */
export async function removeReminder(taskId, version) {
  try {
    await withTimeout(getRemindersQueue().remove(jobIdFor(taskId, version)));
  } catch (error) {
    console.warn(`[reminders] could not remove an outdated job of task ${taskId}: ${error.message}`);
  }
}
