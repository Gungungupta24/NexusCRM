// Entry point for the API process: connects to dependencies, starts listening,
// and shuts down cleanly on Ctrl+C or when the hosting platform stops the service.
import { createApp } from "./src/app.js";
import { env } from "./src/config/env.js";
import { prisma } from "./src/config/prisma.js";
import { redis } from "./src/config/redis.js";
import { closeLeadAllocationQueue } from "./src/queues/leadAllocation.queue.js";
import { closeRemindersQueue } from "./src/queues/reminders.queue.js";
import { closeSubscriptionsQueue } from "./src/queues/subscriptions.queue.js";
import { startBackgroundWork } from "./src/workers/backgroundWork.js";

async function start() {
  // PostgreSQL is required: refuse to start without it.
  await prisma.$connect();
  await prisma.$queryRaw`SELECT 1`;
  console.log("[database] connected");

  // Redis is important but not fatal: the server starts, and /health reports it as down.
  try {
    await redis.connect();
  } catch (error) {
    console.warn(`[redis] unavailable at startup: ${error.message}`);
  }

  const server = createApp().listen(env.PORT, () => {
    console.log(`[server] NexusCRM API listening on http://localhost:${env.PORT} (${env.NODE_ENV})`);
  });

  // RUN_WORKER_IN_API: the background workers run in this process too (free hosting plans).
  // Their start failing must not take the API down: it is retried on the next restart.
  let stopWorkers = async () => {};
  if (env.RUN_WORKER_IN_API) {
    console.log("[server] RUN_WORKER_IN_API is on: starting the background workers in this process");
    startBackgroundWork()
      .then((stop) => {
        stopWorkers = stop;
      })
      .catch((error) => console.error(`[worker] failed to start: ${error.message}`));
  }

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[server] ${signal} received, shutting down...`);

    // Stop accepting new requests, let in-flight ones finish, then close connections.
    server.close(async () => {
      await stopWorkers().catch(() => {}); // let running jobs finish first
      await Promise.allSettled([
        prisma.$disconnect(),
        redis.quit(),
        closeLeadAllocationQueue(),
        closeRemindersQueue(),
        closeSubscriptionsQueue(),
      ]);
      console.log("[server] shutdown complete");
      process.exit(0);
    });

    // Safety net: force exit if something hangs.
    setTimeout(() => process.exit(1), 25_000).unref();
  }

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

start().catch(async (error) => {
  console.error("[server] failed to start:", error.message);
  await prisma.$disconnect().catch(() => {});
  process.exit(1);
});
