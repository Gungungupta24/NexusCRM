import { Router } from "express";
import {
  apiRateLimit,
  loginRateLimit,
  passwordResetConfirmRateLimit,
  passwordResetRequestRateLimit,
  registerRateLimit,
} from "../../middleware/rateLimit.js";
import { requireAuth } from "../../middleware/requireAuth.js";
import { validate } from "../../middleware/validate.js";
import { confirmReset, login, logout, me, register, requestReset } from "./auth.controller.js";
import { loginSchema, passwordResetConfirmSchema, passwordResetRequestSchema, registerSchema } from "./auth.schemas.js";

export const authRouter = Router();

authRouter.post("/register", validate({ body: registerSchema }), registerRateLimit, register);
authRouter.post("/login", validate({ body: loginSchema }), loginRateLimit, login);
authRouter.post("/logout", apiRateLimit, logout);
authRouter.get("/me", apiRateLimit, requireAuth, me);
authRouter.post(
  "/password-reset/request",
  validate({ body: passwordResetRequestSchema }),
  passwordResetRequestRateLimit,
  requestReset,
);
authRouter.post(
  "/password-reset/confirm",
  validate({ body: passwordResetConfirmSchema }),
  passwordResetConfirmRateLimit,
  confirmReset,
);
