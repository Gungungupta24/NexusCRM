import { env } from "../../config/env.js";
import { prisma } from "../../config/prisma.js";
import { redis } from "../../config/redis.js";

const CHECK_TIMEOUT_MS = 3_000;

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Runs one dependency check and reports its status and latency.
async function runCheck(check) {
  const startedAt = performance.now();
  try {
    await withTimeout(check(), CHECK_TIMEOUT_MS);
    return { status: "up", latencyMs: Math.round(performance.now() - startedAt) };
  } catch (error) {
    return {
      status: "down",
      latencyMs: Math.round(performance.now() - startedAt),
      // Error messages can reveal hostnames, so hide them in production.
      ...(env.isProduction ? {} : { error: error.message }),
    };
  }
}

export async function getHealthStatus() {
  const [database, redisCheck] = await Promise.all([
    runCheck(() => prisma.$queryRaw`SELECT 1`),
    runCheck(() => redis.ping()),
  ]);

  const healthy = database.status === "up" && redisCheck.status === "up";

  return {
    healthy,
    report: {
      status: healthy ? "ok" : "degraded",
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      checks: { database, redis: redisCheck },
    },
  };
}
