// Consumer side of the `lead-allocation` queue.
import { UnrecoverableError } from "bullmq";
import { z } from "zod";
import { allocateLead, markAllocationFailed, reconcilePendingAllocations } from "../modules/leads/allocation.service.js";
import { ALLOCATE_JOB, LEAD_ALLOCATION_QUEUE, RECONCILE_JOB } from "../queues/leadAllocation.queue.js";
import { createQueueWorker } from "./createWorker.js";

const jobSchema = z.object({ organizationId: z.uuid(), leadId: z.uuid() });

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

async function onFinalFailure(job) {
  const parsed = jobSchema.safeParse(job.data);
  if (job.name !== ALLOCATE_JOB || !parsed.success) return;
  try {
    await markAllocationFailed(parsed.data);
  } catch (dbError) {
    // The lead stays PENDING, so reconciliation picks it up later.
    console.error(`[worker] could not mark lead ${parsed.data.leadId} as FAILED: ${dbError.message}`);
  }
}

export const createLeadAllocationWorker = () => createQueueWorker(LEAD_ALLOCATION_QUEUE, processJob, { onFinalFailure });
