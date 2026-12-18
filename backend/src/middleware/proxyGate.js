// Production only (PROXY_SECRET set): the API answers only requests that came through our
// Vercel frontend, which adds a secret header to every /api request (frontend/vercel.json).
//
// Why: in production the API sits behind Vercel, Cloudflare and Render. Without this gate,
// anybody could call the Render address directly and write any X-Forwarded-For they like, so
// per-IP rate limits could be dodged. With it, every accepted request passed through Vercel, and
// Vercel replaces an X-Forwarded-For sent by the visitor: its first entry is the visitor's IP.
//
// Not gated: the Razorpay webhook (mounted earlier; its signature proves the sender) and
// /health (the hosting platform's checks call Render directly).
import { createHash, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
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

    const visitor = req.get("x-forwarded-for")?.split(",")[0].trim();
    if (visitor && isIP(visitor)) req.visitorIp = visitor;
    next();
  };
}

// The address rate limits count: the visitor's IP behind the gate, otherwise Express's req.ip
// (TRUST_PROXY_HOPS).
export const requestIp = (req) => req.visitorIp ?? req.ip;
