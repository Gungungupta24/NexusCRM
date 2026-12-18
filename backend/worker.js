// Entry point for the background worker: a separate process next to the API (server.js).
// Slow or retried work runs here, so it never delays an HTTP request, and either process can
// restart without the other. Start it with `npm run worker` (or `npm run dev:worker`).
// On a hosting plan without a free background worker, set RUN_WORKER_IN_API=true instead:
// server.js then runs the same workers inside the API process.
import { prisma } from "./src/config/prisma.js";
import { redis } from "./src/config/redis.js";
import { closeLeadAllocationQueue } from "./src/queues/leadAllocation.queue.js";
import { closeRemindersQueue } from "./src/queues/reminders.queue.js";
import { closeSubscriptionsQueue } from "./src/queues/subscriptions.queue.js";
import { startBackgroundWork } from "./src/workers/backgroundWork.js";

async function start() {
  await prisma.$queryRaw`SELECT 1`;
  console.log("[database] connected");

  // Used to invalidate caches. Not fatal: ioredis keeps reconnecting in the background.
  await redis.connect().catch((error) => console.warn(`[redis] unavailable at startup: ${error.message}`));

  let stopWorkers = async () => {};
  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[worker] ${signal} received, finishing running jobs...`);
    setTimeout(() => process.exit(1), 25_000).unref(); // safety net
    await stopWorkers();
    await Promise.all([closeLeadAllocationQueue(), closeRemindersQueue(), closeSubscriptionsQueue()]);
    redis.disconnect();
    await prisma.$disconnect();
    console.log("[worker] shutdown complete");
    process.exit(0);
  }
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  stopWorkers = await startBackgroundWork();
}

start().catch((error) => {
  console.error("[worker] failed to start:", error.message);
  process.exit(1);
});
