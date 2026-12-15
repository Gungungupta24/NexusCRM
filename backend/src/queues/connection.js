// Redis connections for BullMQ.
//
// Unlike the shared cache client, a queue connection must never give up: the worker blocks on
// it waiting for jobs and has to survive a Redis restart, hence `maxRetriesPerRequest: null`.
// BullMQ has its own `prefix` option and refuses ioredis' `keyPrefix`.
import { Redis } from "ioredis";
import { env } from "../config/env.js";

export const QUEUE_PREFIX = `${env.REDIS_KEY_PREFIX}bull`;

export function createQueueConnection(name) {
  const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  let lastErrorMessage = null;
  connection.on("error", (error) => {
    if (error.message !== lastErrorMessage) {
      lastErrorMessage = error.message;
      console.error(`[${name}] redis: ${error.message}`);
    }
  });
  connection.on("ready", () => {
    lastErrorMessage = null;
  });
  return connection;
}
