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

export const registerSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(100),
  email: emailSchema,
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .refine(fitsBcrypt, "Password is too long")
    .refine((value) => /[A-Za-z]/.test(value) && /\d/.test(value), "Password must contain a letter and a number"),
});

export const loginSchema = z.object({
  email: emailSchema,
  // No strength rules here: just "present and not absurdly long".
  password: z.string().min(1, "Password is required").refine(fitsBcrypt, "Password is too long"),
});
