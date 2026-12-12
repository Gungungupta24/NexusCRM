// Shared Redis client for caching, rate limiting and health checks.
//
// NOTE: BullMQ (Day 5) needs its OWN connections with `maxRetriesPerRequest: null`,
// because a blocking queue connection must wait forever instead of failing fast.
// This client is the opposite: cache calls should fail fast so the API can fall
// back to PostgreSQL when Redis is unavailable.
import { Redis } from "ioredis";
import { env } from "./env.js";

export const redis = new Redis(env.REDIS_URL, {
  lazyConnect: true, // connect explicitly in server.js (keeps tests and scripts side-effect free)
  connectTimeout: 5_000,
  maxRetriesPerRequest: 1,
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
