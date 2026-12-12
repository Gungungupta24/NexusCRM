// Session = a signed JWT stored in an HttpOnly cookie.
//
// - HttpOnly: JavaScript in the page cannot read the cookie, so an XSS bug cannot steal it.
// - Secure (production): only sent over HTTPS.
// - SameSite=Lax: the browser does not send it on cross-site POST/PATCH/DELETE requests,
//   which blocks most CSRF. The Origin check (middleware/originCheck.js) adds a second layer.
// - The JWT contains ONLY the user id. Roles are NOT in the token: they are loaded from the
//   database on every tenant request, so role changes and deactivation apply immediately.
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";

export const SESSION_COOKIE = "nexus_session";

const JWT_ALGORITHM = "HS256";
const JWT_ISSUER = "nexuscrm-api";
const JWT_AUDIENCE = "nexuscrm-web";
const ttlSeconds = env.SESSION_TTL_HOURS * 60 * 60;

export function signSessionToken(userId) {
  return jwt.sign({}, env.JWT_SECRET, {
    algorithm: JWT_ALGORITHM,
    subject: userId,
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    expiresIn: ttlSeconds,
  });
}

// Returns the user id, or null if the token is missing, tampered with, or expired.
export function verifySessionToken(token) {
  if (!token) return null;
  try {
    const payload = jwt.verify(token, env.JWT_SECRET, {
      algorithms: [JWT_ALGORITHM], // pinning the algorithm prevents "alg: none" style attacks
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
    return typeof payload.sub === "string" ? payload.sub : null;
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

export function setSessionCookie(res, userId) {
  res.cookie(SESSION_COOKIE, signSessionToken(userId), {
    ...cookieOptions(),
    maxAge: ttlSeconds * 1000,
  });
}

export function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE, cookieOptions());
}
