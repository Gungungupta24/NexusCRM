// Authentication: "who are you?"
// Verifies the session cookie and attaches `req.auth = { userId }`.
// It does NOT decide what the user may access; that is requireTenant/requireRole.
import { AppError } from "../utils/AppError.js";
import { SESSION_COOKIE, verifySessionToken } from "../utils/session.js";

export function requireAuth(req, _res, next) {
  const userId = verifySessionToken(req.cookies?.[SESSION_COOKIE]);
  if (!userId) return next(AppError.unauthorized());

  req.auth = { userId };
  next();
}
