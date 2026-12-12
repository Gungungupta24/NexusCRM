import { AppError } from "../utils/AppError.js";

// Runs only when no route matched the request.
export function notFound(req, _res, next) {
  next(AppError.notFound(`Route ${req.method} ${req.originalUrl} not found`));
}
