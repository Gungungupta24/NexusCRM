// Consumer side of the `subscriptions` queue.
import { UnrecoverableError } from "bullmq";
import { checkExpiries } from "../modules/billing/subscription.service.js";
import { CHECK_EXPIRIES_JOB, SUBSCRIPTIONS_QUEUE } from "../queues/subscriptions.queue.js";
import { createQueueWorker } from "./createWorker.js";

export async function processJob(job) {
  if (job.name !== CHECK_EXPIRIES_JOB) throw new UnrecoverableError(`Unknown job "${job.name}"`);
  return checkExpiries();
}

export const createSubscriptionsWorker = () => createQueueWorker(SUBSCRIPTIONS_QUEUE, processJob);
