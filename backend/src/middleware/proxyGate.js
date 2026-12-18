// Production only (PROXY_SECRET set): the API answers only requests that came through our
// Vercel frontend, which adds a secret header to every /api request (frontend/vercel.json).
//
// Why: the visitor's IP. In production the API sits behind Vercel, Cloudflare and Render.
// Measured live (2026-12-18, forged headers sent through the website):
//   - X-Forwarded-For: a visitor who sends one gets it passed on, and Vercel then doesn't add the
//     real address at all. No position in it can be trusted.
//   - X-Vercel-Forwarded-For: a forged one is passed on too.
//   - Forwarded: Vercel always replaces it with `for=<visitor>;host=...;proto=https`, whatever
//     the visitor sent (several entries, IPv6, other case, "unknown"), and nothing behind Vercel
//     changes it.
// So the visitor's IP is read from Forwarded, but only for requests that carry the secret, i.e.
// that came through Vercel: anybody calling Render directly could write their own Forwarded.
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

    const visitor = forwardedFor(req.get("forwarded"));
    if (visitor) req.visitorIp = visitor;
    next();
  };
}

// The `for=` address of the LAST element of a Forwarded header (RFC 7239), or null.
// Vercel sends exactly one element; taking the last means an element added in front of it could
// never be the one used. Accepts for=1.2.3.4, for="1.2.3.4:80", for="[2001:db8::1]:443".
export function forwardedFor(header) {
  if (!header) return null;
  const element = header.split(",").at(-1);
  for (const pair of element.split(";")) {
    const [name, ...rest] = pair.split("=");
    if (name.trim().toLowerCase() !== "for") continue;
    let value = rest.join("=").trim().replace(/^"|"$/g, "");
    const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(value);
    if (bracketed) value = bracketed[1];
    else if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(value)) value = value.replace(/:\d+$/, "");
    return isIP(value) ? value : null;
  }
  return null;
}

// The address rate limits count: the visitor's IP behind the gate, otherwise Express's req.ip.
export const requestIp = (req) => req.visitorIp ?? req.ip;
