// Consumer side of the `lead-allocation` queue.
import { UnrecoverableError, Worker } from "bullmq";
import { z } from "zod";
import { allocateLead, markAllocationFailed, reconcilePendingAllocations } from "../modules/leads/allocation.service.js";
import { createQueueConnection, QUEUE_PREFIX } from "../queues/connection.js";
import { ALLOCATE_JOB, LEAD_ALLOCATION_QUEUE, RECONCILE_JOB } from "../queues/leadAllocation.queue.js";

const jobSchema = z.object({ organizationId: z.uuid(), leadId: z.uuid() });

// A thrown error makes BullMQ retry the job with backoff. UnrecoverableError = don't retry,
// because the job itself is wrong and will never succeed.
export async function processJob(job) {
  if (job.name === RECONCILE_JOB) return reconcilePendingAllocations();
  if (job.name !== ALLOCATE_JOB) throw new UnrecoverableError(`Unknown job "${job.name}"`);

  // Job data is input like any other: check its shape here, and allocateLead() finds the lead
  // only if it really belongs to that organization.
  const parsed = jobSchema.safeParse(job.data);
  if (!parsed.success) throw new UnrecoverableError("Invalid job data");
  const result = await allocateLead(parsed.data);
  if (result.outcome === "NOT_FOUND") throw new UnrecoverableError("Lead not found in this organization");
  return result;
}

async function handleFailure(job, error) {
  const attempts = job?.opts.attempts ?? 1;
  const final = !job || error instanceof UnrecoverableError || job.attemptsMade >= attempts;
  console.error(
    `[worker] job ${job?.name} ${job?.id} failed (attempt ${job?.attemptsMade}/${attempts}${final ? ", giving up" : ", will retry"}): ${error.message}`,
  );
  const parsed = jobSchema.safeParse(job?.data);
  if (!final || job?.name !== ALLOCATE_JOB || !parsed.success) return;
  try {
    await markAllocationFailed(parsed.data);
  } catch (dbError) {
    // The lead stays PENDING, so reconciliation picks it up later.
    console.error(`[worker] could not mark lead ${parsed.data.leadId} as FAILED: ${dbError.message}`);
  }
}

export function createLeadAllocationWorker() {
  const connection = createQueueConnection("lead-allocation worker");
  const worker = new Worker(LEAD_ALLOCATION_QUEUE, processJob, { connection, prefix: QUEUE_PREFIX, concurrency: 5 });

  worker.on("completed", (job, result) => console.log(`[worker] job ${job.name} ${job.id} done: ${JSON.stringify(result)}`));
  worker.on("failed", handleFailure);
  worker.on("error", () => {}); // connection errors are logged by the connection

  return {
    worker,
    async close() {
      await worker.close(); // waits for running jobs
      connection.disconnect();
    },
  };
}
