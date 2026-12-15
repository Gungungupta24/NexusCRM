// Shared Redis client for caching, rate limiting and health checks.
//
// NOTE: BullMQ uses its OWN connections (src/queues/connection.js), which wait for Redis
// forever. This client is the opposite: cache calls should fail fast so the API can fall
// back to PostgreSQL when Redis is unavailable.
import { Redis } from "ioredis";
import { env } from "./env.js";

export const redis = new Redis(env.REDIS_URL, {
  lazyConnect: true, // connect explicitly in server.js (keeps tests and scripts side-effect free)
  connectTimeout: 5_000,
  maxRetriesPerRequest: 1,
  enableOfflineQueue: false, // while disconnected, fail at once instead of queueing commands
  commandTimeout: 2_000, // a hanging Redis must not hang API requests
  keyPrefix: env.REDIS_KEY_PREFIX,
});

// Without an 'error' listener, ioredis connection errors would crash the process.
let lastErrorMessage = null;
redis.on("error", (error) => {
  if (error.message !== lastErrorMessage) {
    lastErrorMessage = error.message;
    console.error(`[redis] ${error.message}`);
  }
});
redis.on("ready", () => {
  lastErrorMessage = null;
  console.log("[redis] connected");
});
