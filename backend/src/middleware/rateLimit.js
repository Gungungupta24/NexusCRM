// Redis-based rate limiting: "at most N requests per window for this identifier".
//
// The counters live in Redis, not in process memory, so several API instances share them and
// a restart doesn't reset them. Algorithm: fixed window (one counter that expires).
//
// If Redis is down, requests are ALLOWED ("fail open"): an outage of the limiter should not
// take login and the whole API down with it.
import { createHash } from "node:crypto";
import { isIPv6 } from "node:net";
import { env } from "../config/env.js";
import { redis } from "../config/redis.js";
import { requestIp } from "./proxyGate.js";
import { AppError } from "../utils/AppError.js";
import { SESSION_COOKIE, verifySessionToken } from "../utils/session.js";

const MINUTE = 60;

// One IPv6 customer normally owns a whole /64 network (2^64 addresses), so counting single
// addresses would be pointless: use the first four groups.
export function clientIp(ip = "unknown") {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1];
  if (!isIPv6(ip)) return ip;
  const [head, tail] = ip.split("%")[0].split("::");
  const groups = head ? head.split(":") : [];
  if (tail !== undefined) {
    const tailGroups = tail ? tail.split(":") : [];
    while (groups.length + tailGroups.length < 8) groups.push("0");
    groups.push(...tailGroups);
  }
  return `${groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(":")}::/64`;
}

// Emails are hashed: personal data doesn't belong in Redis key names.
const hash = (value) => createHash("sha256").update(value).digest("hex").slice(0, 32);

/**
 * Counts this request for every rule, in one atomic round trip. For each rule:
 *   SET key 0 EX window NX   start a window, unless one is already running
 *   INCR key                 count this request (keeps the expiry)
 *   PTTL key                 time until the window ends
 */
async function consume(rules) {
  const multi = redis.multi();
  for (const { key, windowSeconds } of rules) {
    multi.set(key, 0, "EX", windowSeconds, "NX").incr(key).pttl(key);
  }
  const replies = (await multi.exec()).map(([error, reply]) => {
    if (error) throw error;
    return reply;
  });
  return rules.map(({ limit }, i) => ({
    limit,
    remaining: limit - replies[i * 3 + 1],
    resetSeconds: Math.max(1, Math.ceil(replies[i * 3 + 2] / 1000)),
  }));
}

// `getRules(req)` returns [{ id, limit, windowSeconds }]: ALL of them must have room.
export function rateLimit(name, getRules) {
  return async (req, res, next) => {
    if (!env.RATE_LIMIT_ENABLED) return next();

    let results;
    try {
      results = await consume(getRules(req).map((rule) => ({ ...rule, key: `ratelimit:${name}:${rule.id}` })));
    } catch (error) {
      console.warn(`[rate-limit] Redis unavailable, request allowed: ${error.message}`);
      return next();
    }

    // Report the rule that is closest to its limit.
    const tightest = results.reduce((a, b) => (b.remaining < a.remaining ? b : a));
    res.set({
      "RateLimit-Limit": String(tightest.limit),
      "RateLimit-Remaining": String(Math.max(0, tightest.remaining)),
      "RateLimit-Reset": String(tightest.resetSeconds),
    });

    const exceeded = results.filter((result) => result.remaining < 0);
    if (exceeded.length === 0) return next();

    const retryAfterSeconds = Math.max(...exceeded.map((result) => result.resetSeconds));
    res.set("Retry-After", String(retryAfterSeconds));
    throw new AppError(429, "RATE_LIMITED", "Too many requests. Please wait a moment and try again", { retryAfterSeconds });
  };
}

// ── Limits used by the routes ───────────────────────────────────────────────────

// Logged-in users are counted per user, so colleagues behind one office IP don't share a limit.
export const apiRateLimit = rateLimit("api", (req) => {
  const userId = verifySessionToken(req.cookies?.[SESSION_COOKIE]);
  return [{ id: userId ? `user:${userId}` : `ip:${clientIp(requestIp(req))}`, limit: 300, windowSeconds: MINUTE }];
});

// Runs after validate(), so the email is already normalised. The strict limit is per
// IP + email, not per email alone: otherwise anybody could lock a victim out of their account.
// The looser per-email limit doesn't depend on the IP at all: behind several proxies (Vercel,
// Cloudflare, Render) the IP an app sees can change with every request, or be forged, and
// password guessing must stay bounded even then. Worst case it locks an account for an hour.
export const loginRateLimit = rateLimit("login", (req) => {
  const ip = clientIp(requestIp(req));
  const email = hash(req.validated.body.email);
  return [
    { id: `ip:${ip}`, limit: 50, windowSeconds: 15 * MINUTE },
    { id: `ip:${ip}:email:${email}`, limit: 10, windowSeconds: 15 * MINUTE },
    { id: `email:${email}`, limit: 50, windowSeconds: 60 * MINUTE },
  ];
});

export const registerRateLimit = rateLimit("register", (req) => [
  { id: `ip:${clientIp(requestIp(req))}`, limit: 20, windowSeconds: 60 * MINUTE },
]);

// Each order is a call to Razorpay. Runs after requireTenant.
export const paymentOrderRateLimit = rateLimit("payment-order", (req) => [
  { id: `org:${req.tenant.organizationId}`, limit: 20, windowSeconds: 15 * MINUTE },
]);

export const invitationRateLimit = rateLimit("invitation", (req) => [
  { id: `ip:${clientIp(requestIp(req))}`, limit: 60, windowSeconds: 15 * MINUTE },
]);

// Per IP, and per email so nobody can flood one person's inbox with reset emails.
// Runs after validate(), so the email is already normalised.
export const passwordResetRequestRateLimit = rateLimit("password-reset", (req) => [
  { id: `ip:${clientIp(requestIp(req))}`, limit: 10, windowSeconds: 15 * MINUTE },
  { id: `email:${hash(req.validated.body.email)}`, limit: 3, windowSeconds: 60 * MINUTE },
]);

// Tokens are 256 random bits, so guessing is hopeless anyway; this only caps the bcrypt work.
export const passwordResetConfirmRateLimit = rateLimit("password-reset-confirm", (req) => [
  { id: `ip:${clientIp(requestIp(req))}`, limit: 20, windowSeconds: 15 * MINUTE },
]);
