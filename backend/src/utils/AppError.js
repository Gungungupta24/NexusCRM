// An expected, client-facing error (e.g. "not found", "forbidden").
// Throw it from services; the central error handler turns it into a JSON response.
export class AppError extends Error {
  constructor(statusCode, code, message, details) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code; // stable machine-readable code, e.g. "NOT_FOUND"
    this.details = details;
  }

  static badRequest(message = "Bad request", details) {
    return new AppError(400, "BAD_REQUEST", message, details);
  }

  static unauthorized(message = "Authentication required") {
    return new AppError(401, "UNAUTHORIZED", message);
  }

  static forbidden(message = "You do not have permission to perform this action") {
    return new AppError(403, "FORBIDDEN", message);
  }

  static notFound(message = "Resource not found") {
    return new AppError(404, "NOT_FOUND", message);
  }

  static conflict(message = "Resource conflict", details) {
    return new AppError(409, "CONFLICT", message, details);
  }
}
