// Entry point for the background worker: a separate process next to the API (server.js).
// Slow or retried work runs here, so it never delays an HTTP request, and either process can
// restart without the other. Start it with `npm run worker` (or `npm run dev:worker`).
import { prisma } from "./src/config/prisma.js";
import { emailEnabled } from "./src/config/mailer.js";
import { redis } from "./src/config/redis.js";
import { reconcilePendingAllocations } from "./src/modules/leads/allocation.service.js";
import { checkExpiries } from "./src/modules/billing/subscription.service.js";
import { reconcileReminders } from "./src/modules/tasks/reminders.service.js";
import { closeLeadAllocationQueue, getLeadAllocationQueue, RECONCILE_JOB } from "./src/queues/leadAllocation.queue.js";
import { closeRemindersQueue, getRemindersQueue, RECONCILE_REMINDERS_JOB } from "./src/queues/reminders.queue.js";
import { CHECK_EXPIRIES_JOB, closeSubscriptionsQueue, getSubscriptionsQueue } from "./src/queues/subscriptions.queue.js";
import { createLeadAllocationWorker } from "./src/workers/leadAllocation.worker.js";
import { createRemindersWorker } from "./src/workers/reminders.worker.js";
import { createSubscriptionsWorker } from "./src/workers/subscriptions.worker.js";

// Not more often: each run wakes the database, and Neon's free plan bills active time.
const RECONCILE_EVERY_MS = 15 * 60 * 1000;
const CHECK_EXPIRIES_EVERY_MS = 60 * 60 * 1000;

async function start() {
  await prisma.$queryRaw`SELECT 1`;
  console.log("[database] connected");

  // Used to invalidate caches. Not fatal: ioredis keeps reconnecting in the background.
  await redis.connect().catch((error) => console.warn(`[redis] unavailable at startup: ${error.message}`));

  const workers = [createLeadAllocationWorker(), createRemindersWorker(), createSubscriptionsWorker()];

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[worker] ${signal} received, finishing running jobs...`);
    setTimeout(() => process.exit(1), 25_000).unref(); // safety net
    await Promise.all(workers.map((worker) => worker.close()));
    await Promise.all([closeLeadAllocationQueue(), closeRemindersQueue(), closeSubscriptionsQueue()]);
    redis.disconnect();
    await prisma.$disconnect();
    console.log("[worker] shutdown complete");
    process.exit(0);
  }
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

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
  // And once right now, to catch up on what happened while no worker was running.
  console.log("[worker] reconciliation at startup:", {
    leads: await reconcilePendingAllocations(),
    reminders: await reconcileReminders(),
    subscriptions: await checkExpiries(),
  });
}

start().catch((error) => {
  console.error("[worker] failed to start:", error.message);
  process.exit(1);
});
