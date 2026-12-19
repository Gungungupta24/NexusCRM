import { z } from "zod";

// bcrypt only uses the first 72 BYTES of a password and silently ignores the rest,
// so longer passwords are rejected instead of being quietly truncated.
const MAX_PASSWORD_BYTES = 72;
const fitsBcrypt = (value) => Buffer.byteLength(value, "utf8") <= MAX_PASSWORD_BYTES;

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email("Enter a valid email address"));

// Rules for every NEW password (registration and reset). The frontend mirrors them.
export const newPasswordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .refine(fitsBcrypt, "Password is too long")
  .refine((value) => /[A-Za-z]/.test(value) && /\d/.test(value), "Password must contain a letter and a number");

export const registerSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(100),
  email: emailSchema,
  password: newPasswordSchema,
});

export const loginSchema = z.object({
  email: emailSchema,
  // No strength rules here: just "present and not absurdly long".
  password: z.string().min(1, "Password is required").refine(fitsBcrypt, "Password is too long"),
});

export const passwordResetRequestSchema = z.object({ email: emailSchema }).strict();

// A malformed token can never match, so it gets the same answer as an unknown one (service).
export const passwordResetConfirmSchema = z
  .object({
    token: z.string().trim().max(100),
    password: newPasswordSchema,
  })
  .strict();
