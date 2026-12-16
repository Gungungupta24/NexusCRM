// Producer side of the `lead-allocation` queue: the API (and the reconciliation job) add jobs
// here; src/workers/leadAllocation.worker.js processes them in a separate process.
import { addUniqueJob, createLazyQueue, withTimeout } from "./queue.js";

export const LEAD_ALLOCATION_QUEUE = "lead-allocation";
export const ALLOCATE_JOB = "allocate";
export const RECONCILE_JOB = "reconcile";

const lazyQueue = createLazyQueue(LEAD_ALLOCATION_QUEUE);
export const getLeadAllocationQueue = lazyQueue.get;
export const closeLeadAllocationQueue = lazyQueue.close;

/**
 * Asks the worker to assign a lead. Returns false instead of throwing when Redis is down:
 * the lead is already saved as PENDING, and the reconciliation job queues it again later.
 */
export async function enqueueLeadAllocation({ organizationId, leadId, requestedAt }) {
  try {
    // Same request -> same id. A later request for the same lead has another timestamp, so it
    // is a new job.
    const jobId = `${leadId}-${requestedAt.getTime()}`;
    await withTimeout(addUniqueJob(getLeadAllocationQueue(), ALLOCATE_JOB, { organizationId, leadId }, { jobId }));
    return true;
  } catch (error) {
    console.error(`[lead-allocation] could not queue lead ${leadId}, it stays PENDING: ${error.message}`);
    return false;
  }
}
