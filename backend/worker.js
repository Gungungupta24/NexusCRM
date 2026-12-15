// Entry point for the background worker: a separate process next to the API (server.js).
// Slow or retried work runs here, so it never delays an HTTP request, and either process can
// restart without the other. Start it with `npm run worker` (or `npm run dev:worker`).
import { prisma } from "./src/config/prisma.js";
import { redis } from "./src/config/redis.js";
import { reconcilePendingAllocations } from "./src/modules/leads/allocation.service.js";
import { closeLeadAllocationQueue, getLeadAllocationQueue, RECONCILE_JOB } from "./src/queues/leadAllocation.queue.js";
import { createLeadAllocationWorker } from "./src/workers/leadAllocation.worker.js";

// Not more often: each run wakes the database, and Neon's free plan bills active time.
const RECONCILE_EVERY_MS = 15 * 60 * 1000;

async function start() {
  await prisma.$queryRaw`SELECT 1`;
  console.log("[database] connected");

  // Used to invalidate caches. Not fatal: ioredis keeps reconnecting in the background.
  await redis.connect().catch((error) => console.warn(`[redis] unavailable at startup: ${error.message}`));

  const leadAllocation = createLeadAllocationWorker();

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[worker] ${signal} received, finishing running jobs...`);
    setTimeout(() => process.exit(1), 25_000).unref(); // safety net
    await leadAllocation.close();
    await closeLeadAllocationQueue();
    redis.disconnect();
    await prisma.$disconnect();
    console.log("[worker] shutdown complete");
    process.exit(0);
  }
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  console.log("[worker] waiting for lead-allocation jobs");

  // A job scheduler lives in Redis under its id: several workers still share ONE schedule.
  await getLeadAllocationQueue().upsertJobScheduler(
    "reconcile-pending-allocations",
    { every: RECONCILE_EVERY_MS },
    { name: RECONCILE_JOB, opts: { attempts: 1 } },
  );
  // And once right now, to catch up on what happened while no worker was running.
  console.log("[worker] reconciliation at startup:", await reconcilePendingAllocations());
}

start().catch((error) => {
  console.error("[worker] failed to start:", error.message);
  process.exit(1);
});
