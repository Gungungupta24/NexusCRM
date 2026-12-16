// Consumer side of the `follow-up-reminders` queue.
import { UnrecoverableError } from "bullmq";
import { z } from "zod";
import { processReminder, reconcileReminders } from "../modules/tasks/reminders.service.js";
import { RECONCILE_REMINDERS_JOB, REMIND_JOB, REMINDERS_QUEUE } from "../queues/reminders.queue.js";
import { createQueueWorker } from "./createWorker.js";

const jobSchema = z.object({ organizationId: z.uuid(), taskId: z.uuid(), version: z.number().int().min(0) });

export async function processJob(job) {
  if (job.name === RECONCILE_REMINDERS_JOB) return reconcileReminders();
  if (job.name !== REMIND_JOB) throw new UnrecoverableError(`Unknown job "${job.name}"`);
  const parsed = jobSchema.safeParse(job.data);
  if (!parsed.success) throw new UnrecoverableError("Invalid job data");
  return processReminder(parsed.data);
}

export const createRemindersWorker = () => createQueueWorker(REMINDERS_QUEUE, processJob);
