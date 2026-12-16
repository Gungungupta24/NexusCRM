// Consumer-side setup shared by all queues.
import { UnrecoverableError, Worker } from "bullmq";
import { createQueueConnection, QUEUE_PREFIX } from "../queues/connection.js";

/**
 * Starts a worker for one queue. An error thrown by `processJob` makes BullMQ retry the job with
 * backoff; UnrecoverableError = don't retry, because the job will never succeed.
 * `onFinalFailure(job)` runs after the last attempt.
 */
export function createQueueWorker(queueName, processJob, { onFinalFailure } = {}) {
  const connection = createQueueConnection(`${queueName} worker`);
  const worker = new Worker(queueName, processJob, { connection, prefix: QUEUE_PREFIX, concurrency: 5 });

  worker.on("completed", (job, result) => console.log(`[worker] ${queueName} ${job.name} ${job.id} done: ${JSON.stringify(result)}`));
  worker.on("failed", async (job, error) => {
    const attempts = job?.opts.attempts ?? 1;
    const final = !job || error instanceof UnrecoverableError || job.attemptsMade >= attempts;
    console.error(
      `[worker] ${queueName} ${job?.name} ${job?.id} failed (attempt ${job?.attemptsMade}/${attempts}${final ? ", giving up" : ", will retry"}): ${error.message}`,
    );
    if (final && job) await onFinalFailure?.(job);
  });
  worker.on("error", () => {}); // connection errors are logged by the connection

  return {
    worker,
    async close() {
      await worker.close(); // waits for running jobs
      connection.disconnect();
    },
  };
}
