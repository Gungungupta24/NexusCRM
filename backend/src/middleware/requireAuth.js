// Authentication: "who are you?"
// Verifies the session cookie and attaches `req.auth = { userId, tokenVersion }`.
// It does NOT decide what the user may access; that is requireTenant/requireRole.
//
// A valid signature is not enough: the token's tokenVersion must still equal the user's
// (a password reset raises it, which ends every older session). Two ways to check it:
//   - requireAuth: reads the user row (one small query). For routes outside an organization.
//   - requireSessionToken + requireTenant: requireTenant compares the version in the same
//     query that loads the membership, so tenant requests pay no extra database round trip.
import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/AppError.js";
import { readSessionToken, SESSION_COOKIE } from "../utils/session.js";

// Signature and expiry only. ONLY for use directly before requireTenant (src/routes/index.js).
export function requireSessionToken(req, _res, next) {
  const session = readSessionToken(req.cookies?.[SESSION_COOKIE]);
  if (!session) return next(AppError.unauthorized());

  req.auth = session;
  next();
}

export async function requireAuth(req, _res, next) {
  const session = readSessionToken(req.cookies?.[SESSION_COOKIE]);
  if (!session) throw AppError.unauthorized();

  const user = await prisma.user.findUnique({ where: { id: session.userId }, select: { tokenVersion: true } });
  if (!user || user.tokenVersion !== session.tokenVersion) throw sessionEnded();

  req.auth = session;
  next();
}

// Same code as a missing cookie, so the frontend treats it as "logged out".
export const sessionEnded = () => AppError.unauthorized("Your session has ended. Please log in again");
