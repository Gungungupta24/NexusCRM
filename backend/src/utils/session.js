// Session = a signed JWT stored in an HttpOnly cookie.
//
// - HttpOnly: JavaScript in the page cannot read the cookie, so an XSS bug cannot steal it.
// - Secure (production): only sent over HTTPS.
// - SameSite=Lax: the browser does not send it on cross-site POST/PATCH/DELETE requests,
//   which blocks most CSRF. The Origin check (middleware/originCheck.js) adds a second layer.
// - The JWT contains the user id and the user's tokenVersion (no personal data). Raising
//   User.tokenVersion (password reset) ends every older session. Roles are NOT in the token: they are loaded from the
//   database on every tenant request, so role changes and deactivation apply immediately.
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";

export const SESSION_COOKIE = "nexus_session";

const JWT_ALGORITHM = "HS256";
const JWT_ISSUER = "nexuscrm-api";
const JWT_AUDIENCE = "nexuscrm-web";
const ttlSeconds = env.SESSION_TTL_HOURS * 60 * 60;

export function signSessionToken(userId, tokenVersion = 0) {
  return jwt.sign({ ver: tokenVersion }, env.JWT_SECRET, {
    algorithm: JWT_ALGORITHM,
    subject: userId,
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    expiresIn: ttlSeconds,
  });
}

// Returns { userId, tokenVersion }, or null if the token is missing, tampered with, or expired.
// Only the signature is checked here: whether tokenVersion is still current needs the database
// (requireAuth, or requireTenant in the same query as the membership).
export function readSessionToken(token) {
  if (!token) return null;
  try {
    const payload = jwt.verify(token, env.JWT_SECRET, {
      algorithms: [JWT_ALGORITHM], // pinning the algorithm prevents "alg: none" style attacks
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
    if (typeof payload.sub !== "string") return null;
    // Tokens issued before tokenVersion existed carry no `ver`: they belong to version 0.
    const tokenVersion = payload.ver ?? 0;
    return Number.isInteger(tokenVersion) ? { userId: payload.sub, tokenVersion } : null;
  } catch {
    return null;
  }
}

function cookieOptions() {
  return {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: "lax",
    path: "/",
  };
}

// The user id only, for rate-limit keys (no database check needed there).
export function verifySessionToken(token) {
  return readSessionToken(token)?.userId ?? null;
}

export function setSessionCookie(res, userId, tokenVersion = 0) {
  res.cookie(SESSION_COOKIE, signSessionToken(userId, tokenVersion), {
    ...cookieOptions(),
    maxAge: ttlSeconds * 1000,
  });
}

export function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE, cookieOptions());
}
