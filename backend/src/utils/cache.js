// Reusable cache-aside helpers for tenant data.
//
// Cache-aside: look in Redis; on a miss, load from PostgreSQL and store a copy with a TTL.
// PostgreSQL stays the source of truth: if Redis is down, we simply always load from it.
//
// Invalidation uses a version number per organization and scope (e.g. "dashboard"):
//   tenant:{organizationId}:dashboard:version   -> 7
//   tenant:{organizationId}:dashboard:admin     -> { version: "7", value: {...} }
// A cached copy counts only if its version equals the current one, so a single INCR
// invalidates every variant (admin, each employee) at once, without searching for keys.
//
// It also closes a race that a plain DEL has: a reader loads old data, a writer commits and
// deletes the cache, then the slow reader stores the OLD data. Here the reader stores it under
// the version it saw BEFORE loading, which is no longer current, so nobody ever uses it.
import { redis } from "../config/redis.js";

// Must be much longer than any cache TTL, so an old copy can never match a restarted counter.
const VERSION_TTL_SECONDS = 24 * 60 * 60;

const tenantKey = (organizationId, scope, name) => `tenant:${organizationId}:${scope}:${name}`;

const warn = (action, error) => console.warn(`[cache] ${action} failed, continuing without cache: ${error.message}`);

/**
 * Returns { value, status }. status: HIT (from Redis), MISS (loaded, then cached) or
 * BYPASS (Redis unavailable, loaded from the database).
 * `variant` must contain everything the result depends on (role, member, filters).
 */
export async function getOrLoad({ organizationId, scope, variant, ttlSeconds, load }) {
  const versionKey = tenantKey(organizationId, scope, "version");
  const dataKey = tenantKey(organizationId, scope, variant);

  let version;
  try {
    const [currentVersion, cached] = await redis.mget(versionKey, dataKey); // one round trip
    version = currentVersion ?? "0";
    if (cached) {
      const entry = JSON.parse(cached);
      if (entry.version === version) return { value: entry.value, status: "HIT" };
    }
  } catch (error) {
    warn("read", error);
    return { value: await load(), status: "BYPASS" };
  }

  const value = await load();
  try {
    await redis.set(dataKey, JSON.stringify({ version, value }), "EX", ttlSeconds);
  } catch (error) {
    warn("write", error);
  }
  return { value, status: "MISS" };
}

/**
 * Call AFTER the database transaction has committed. Earlier, a reader could cache the old
 * data under the new version. Never throws: the change is already saved, and if Redis is
 * down the TTL limits how long an old copy can be served.
 */
export async function invalidateScope(organizationId, scope) {
  const versionKey = tenantKey(organizationId, scope, "version");
  try {
    const results = await redis.multi().incr(versionKey).expire(versionKey, VERSION_TTL_SECONDS).exec();
    const failed = results.find(([error]) => error);
    if (failed) throw failed[0];
  } catch (error) {
    warn("invalidation", error);
  }
}
