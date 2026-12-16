// Producer-side helpers shared by all queues.
import { Queue } from "bullmq";
import { createQueueConnection, QUEUE_PREFIX } from "./connection.js";

const REDIS_TIMEOUT_MS = 3_000;

// A queue that is created on first use, so importing a queue file (tests, scripts) opens no
// connection.
export function createLazyQueue(name, options = {}) {
  let queue = null;
  let connection = null;
  return {
    get() {
      if (!queue) {
        connection = createQueueConnection(`${name} queue`);
        queue = new Queue(name, {
          connection,
          prefix: QUEUE_PREFIX,
          defaultJobOptions: {
            // 5 attempts with growing pauses: 2s, 4s, 8s, 16s (exponential backoff).
            attempts: 5,
            backoff: { type: "exponential", delay: 2_000 },
            removeOnComplete: true, // the result is in PostgreSQL
            removeOnFail: { age: 7 * 24 * 60 * 60, count: 500 }, // kept for inspection
            ...options,
          },
        });
        queue.on("error", () => {}); // already logged by the connection
      }
      return queue;
    },
    async close() {
      if (!queue) return;
      const [closingQueue, closingConnection] = [queue, connection];
      queue = connection = null;
      // disconnect() as well, because BullMQ doesn't close a connection it was given.
      if (closingConnection.status === "ready") await closingQueue.close();
      closingConnection.disconnect();
    },
  };
}

// Queue connections wait for Redis forever; an API request must not.
export function withTimeout(promise, ms = REDIS_TIMEOUT_MS) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Adds a job under a fixed id. BullMQ ignores an id that already exists, so asking twice for the
 * same work adds one job. A FAILED job is kept under its id and would block a new try, so it is
 * removed first.
 */
export async function addUniqueJob(queue, name, data, { jobId, ...options }) {
  const existing = await queue.getJob(jobId);
  if (existing && (await existing.isFailed())) await existing.remove();
  await queue.add(name, data, { jobId, ...options });
}
