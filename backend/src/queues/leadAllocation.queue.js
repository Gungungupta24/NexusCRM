// Producer side of the `lead-allocation` queue: the API (and the reconciliation job) add jobs
// here; src/workers/leadAllocation.worker.js processes them in a separate process.
import { Queue } from "bullmq";
import { createQueueConnection, QUEUE_PREFIX } from "./connection.js";

export const LEAD_ALLOCATION_QUEUE = "lead-allocation";
export const ALLOCATE_JOB = "allocate";
export const RECONCILE_JOB = "reconcile";

const ENQUEUE_TIMEOUT_MS = 3_000;

let queue = null;
let connection = null;

// Created on first use, so importing this file (tests, scripts) opens no connection.
export function getLeadAllocationQueue() {
  if (!queue) {
    connection = createQueueConnection("lead-allocation queue");
    queue = new Queue(LEAD_ALLOCATION_QUEUE, {
      connection,
      prefix: QUEUE_PREFIX,
      defaultJobOptions: {
        // 5 attempts with growing pauses: 2s, 4s, 8s, 16s (exponential backoff).
        attempts: 5,
        backoff: { type: "exponential", delay: 2_000 },
        removeOnComplete: true, // the result is in PostgreSQL
        removeOnFail: { age: 7 * 24 * 60 * 60, count: 500 }, // kept for inspection
      },
    });
    queue.on("error", () => {}); // already logged by the connection
  }
  return queue;
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function addJob({ organizationId, leadId, requestedAt }) {
  const leadQueue = getLeadAllocationQueue();
  // Same request -> same id, and BullMQ ignores an id that already exists. A later request for
  // the same lead has another timestamp, so it is a new job.
  const jobId = `${leadId}-${requestedAt.getTime()}`;

  // A failed job is kept under its id and would block this one.
  const existing = await leadQueue.getJob(jobId);
  if (existing && (await existing.isFailed())) await existing.remove();

  await leadQueue.add(ALLOCATE_JOB, { organizationId, leadId }, { jobId });
}

/**
 * Asks the worker to assign a lead. Returns false instead of throwing when Redis is down:
 * the lead is already saved as PENDING, and the reconciliation job queues it again later.
 */
export async function enqueueLeadAllocation(request) {
  try {
    await withTimeout(addJob(request), ENQUEUE_TIMEOUT_MS);
    return true;
  } catch (error) {
    console.error(`[lead-allocation] could not queue lead ${request.leadId}, it stays PENDING: ${error.message}`);
    return false;
  }
}

export async function closeLeadAllocationQueue() {
  if (!queue) return;
  const [closingQueue, closingConnection] = [queue, connection];
  queue = connection = null;
  // disconnect() as well, because BullMQ doesn't close a connection it was given.
  if (closingConnection.status === "ready") await closingQueue.close();
  closingConnection.disconnect();
}
