// Production only (PROXY_SECRET set): the API answers only requests that came through our
// Vercel frontend, which adds a secret header to every /api request (frontend/vercel.json).
//
// Why: in production the API sits behind Vercel, Cloudflare and Render. Each of them APPENDS to
// X-Forwarded-For, after whatever the visitor sent (checked live: a forged first entry arrives
// unchanged). So the visitor's real address is at a fixed position counted from the RIGHT, which
// is what Express's "trust proxy" (TRUST_PROXY_HOPS) picks as req.ip. That count is only safe if
// every request takes the same path: without this gate, anybody could call the Render address
// directly (a shorter chain) and have one of their own forged entries counted as their IP.
//
// Not gated: the Razorpay webhook (mounted earlier; its signature proves the sender) and
// /health (the hosting platform's checks call Render directly).
import { createHash, timingSafeEqual } from "node:crypto";
import { AppError } from "../utils/AppError.js";

export const PROXY_SECRET_HEADER = "x-nexus-proxy-secret";

// Hashing first gives both sides the same length, which timingSafeEqual requires.
const digest = (value) => createHash("sha256").update(value).digest();

export function createProxyGate(secret) {
  if (!secret) return (_req, _res, next) => next(); // development and tests
  const expected = digest(secret);

  return (req, _res, next) => {
    if (req.path === "/api/v1/health" || req.path.startsWith("/api/v1/health/")) return next();

    const given = req.get(PROXY_SECRET_HEADER);
    if (!given || !timingSafeEqual(digest(given), expected)) {
      return next(new AppError(403, "DIRECT_ACCESS_FORBIDDEN", "This API is only available through the NexusCRM website"));
    }
    delete req.headers[PROXY_SECRET_HEADER]; // nothing after this needs it
    next();
  };
}

// The address rate limits count. One place, so the rule above stays in one file.
export const requestIp = (req) => req.ip;
