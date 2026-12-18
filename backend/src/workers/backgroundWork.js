// Starts the BullMQ workers and their schedules. Used by worker.js (its own process, the normal
// setup) and by server.js when RUN_WORKER_IN_API is on (one process, for hosting plans that
// have no free background worker).
import { emailEnabled } from "../config/mailer.js";
import { reconcilePendingAllocations } from "../modules/leads/allocation.service.js";
import { checkExpiries } from "../modules/billing/subscription.service.js";
import { reconcileReminders } from "../modules/tasks/reminders.service.js";
import { getLeadAllocationQueue, RECONCILE_JOB } from "../queues/leadAllocation.queue.js";
import { getRemindersQueue, RECONCILE_REMINDERS_JOB } from "../queues/reminders.queue.js";
import { CHECK_EXPIRIES_JOB, getSubscriptionsQueue } from "../queues/subscriptions.queue.js";
import { createLeadAllocationWorker } from "./leadAllocation.worker.js";
import { createRemindersWorker } from "./reminders.worker.js";
import { createSubscriptionsWorker } from "./subscriptions.worker.js";

// Not more often: each run wakes the database, and Neon's free plan bills active time.
const RECONCILE_EVERY_MS = 15 * 60 * 1000;
const CHECK_EXPIRIES_EVERY_MS = 60 * 60 * 1000;

// Returns stopWorkers(): lets running jobs finish, then closes the workers' connections.
// The queues (producers) are closed by the caller, since the API uses them too.
export async function startBackgroundWork() {
  const workers = [createLeadAllocationWorker(), createRemindersWorker(), createSubscriptionsWorker()];
  const stopWorkers = () => Promise.all(workers.map((worker) => worker.close()));

  console.log("[worker] waiting for lead-allocation, follow-up-reminders and subscriptions jobs");
  if (!emailEnabled) console.log("[worker] SMTP is not configured: reminders appear in the app only");

  // A job scheduler lives in Redis under its id: several workers still share ONE schedule.
  await getLeadAllocationQueue().upsertJobScheduler(
    "reconcile-pending-allocations",
    { every: RECONCILE_EVERY_MS },
    { name: RECONCILE_JOB, opts: { attempts: 1 } },
  );
  await getRemindersQueue().upsertJobScheduler(
    "reconcile-reminders",
    { every: RECONCILE_EVERY_MS },
    { name: RECONCILE_REMINDERS_JOB, opts: { attempts: 1 } },
  );
  await getSubscriptionsQueue().upsertJobScheduler(
    "check-expiries",
    { every: CHECK_EXPIRIES_EVERY_MS },
    { name: CHECK_EXPIRIES_JOB, opts: { attempts: 1 } },
  );
  // And once right now, to catch up on what happened while no worker was running
  // (for example while a free hosting instance was asleep).
  console.log("[worker] reconciliation at startup:", {
    leads: await reconcilePendingAllocations(),
    reminders: await reconcileReminders(),
    subscriptions: await checkExpiries(),
  });
  return stopWorkers;
}
