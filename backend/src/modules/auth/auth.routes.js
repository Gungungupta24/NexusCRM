import { Router } from "express";
import { apiRateLimit, loginRateLimit, registerRateLimit } from "../../middleware/rateLimit.js";
import { requireAuth } from "../../middleware/requireAuth.js";
import { validate } from "../../middleware/validate.js";
import { login, logout, me, register } from "./auth.controller.js";
import { loginSchema, registerSchema } from "./auth.schemas.js";

export const authRouter = Router();

authRouter.post("/register", validate({ body: registerSchema }), registerRateLimit, register);
authRouter.post("/login", validate({ body: loginSchema }), loginRateLimit, login);
authRouter.post("/logout", apiRateLimit, logout);
authRouter.get("/me", apiRateLimit, requireAuth, me);
