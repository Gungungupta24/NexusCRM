// CSRF defence in depth (on top of SameSite=Lax cookies).
//
// Browsers attach an `Origin` header to every cross-origin request and to same-origin
// POST/PATCH/PUT/DELETE requests. If a state-changing request carries an Origin that is
// not our frontend, it came from another website (CSRF attempt) and is rejected.
//
// Requests WITHOUT an Origin header are allowed: they come from non-browser clients
// (curl, server-to-server, tests), which cannot ride on a victim's browser cookies.
import { env } from "../config/env.js";
import { AppError } from "../utils/AppError.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function originCheck(req, _res, next) {
  if (SAFE_METHODS.has(req.method)) return next();

  const origin = req.get("origin");
  if (origin && !env.CORS_ORIGINS.includes(origin)) {
    return next(new AppError(403, "INVALID_ORIGIN", "Request origin is not allowed"));
  }
  next();
}
