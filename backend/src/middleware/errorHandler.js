// Central error handler: every error in the app ends up here and is turned into
// one consistent JSON shape:
//   { "success": false, "error": { "code": "...", "message": "...", "details"?: ... } }
//
// Express 5 automatically forwards errors thrown in async route handlers here,
// so no try/catch or asyncHandler wrapper is needed in controllers.
import { ZodError } from "zod";
import { Prisma } from "../generated/prisma/client.ts";
import { env } from "../config/env.js";
import { AppError } from "../utils/AppError.js";

function toAppError(error) {
  if (error instanceof AppError) return error;

  // Request validation failures (Zod schemas, used from Day 2 onward).
  if (error instanceof ZodError) {
    return new AppError(400, "VALIDATION_ERROR", "Request validation failed", error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    })));
  }

  // Malformed JSON body / body too large (thrown by express.json()).
  if (error?.type === "entity.parse.failed") {
    return new AppError(400, "INVALID_JSON", "Request body is not valid JSON");
  }
  if (error?.type === "entity.too.large") {
    return new AppError(413, "PAYLOAD_TOO_LARGE", "Request body is too large");
  }

  // Well-known Prisma errors.
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") return AppError.conflict("A record with these unique values already exists");
    if (error.code === "P2025") return AppError.notFound();
    if (error.code === "P2003") return AppError.badRequest("Referenced record does not exist");
  }

  return null; // unexpected error
}

// The path for the log, without secrets or personal data: the query string can hold search
// terms (names, emails) and invite links carry their secret token in the path.
export function loggablePath(originalUrl) {
  const path = originalUrl.split("?")[0];
  return path.replace(/(\/invitations\/)[A-Za-z0-9_-]{43}(?=\/|$)/, "$1[token]"); // see INVITE_TOKEN_PATTERN
}

// Express recognises an error handler by its 4 parameters, so `_next` must stay.
export function errorHandler(error, req, res, _next) {
  const appError = toAppError(error);

  if (!appError) {
    // Unexpected: log the details server-side, return a generic message to the client.
    console.error(`[error] ${req.method} ${loggablePath(req.originalUrl)}`, error);
    return res.status(500).json({
      success: false,
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "Something went wrong",
        ...(env.isProduction ? {} : { debug: error?.message }),
      },
    });
  }

  return res.status(appError.statusCode).json({
    success: false,
    error: {
      code: appError.code,
      message: appError.message,
      ...(appError.details !== undefined ? { details: appError.details } : {}),
    },
  });
}
