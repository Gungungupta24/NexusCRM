// Loads and validates environment variables ONCE at startup.
// If anything required is missing or malformed, the process exits immediately
// with a clear message instead of failing later in a confusing way.
import "dotenv/config";
import { z } from "zod";

// `SMTP_HOST=` (present but empty) in .env means "not set".
const optional = (schema) => z.preprocess((value) => (value === "" ? undefined : value), schema.optional());

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(5000),

  // Pooled connection (Neon "-pooler" host) used by the running app.
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  // Direct connection used only by Prisma migrations (see prisma.config.js).
  DIRECT_URL: z.url({ protocol: /^postgres(ql)?$/ }),

  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  // Put in front of every Redis key. Lets tests share a Redis server without touching real keys.
  REDIS_KEY_PREFIX: z.string().max(50).default(""),

  RATE_LIMIT_ENABLED: z.stringbool().default(true),
  // How many reverse proxies (hosting platform, CDN) sit in front of the API. With 0, the
  // X-Forwarded-For header is ignored, so clients can't fake their IP to dodge rate limits.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),

  // Secret used to sign session JWTs. Long and random; never commit it.
  JWT_SECRET: z.string().min(32, "must be at least 32 characters"),
  // How long a login lasts (JWT expiry and cookie lifetime).
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(24),
  // bcrypt cost factor: each +1 doubles hashing time. Tests use a low value for speed.
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),

  // Comma-separated list of browser origins allowed to call the API.
  CORS_ORIGINS: z
    .string()
    .default("http://localhost:5173")
    .transform((value) =>
      value
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),

  // Where the frontend runs: used for links in emails.
  APP_URL: z.url({ protocol: /^https?$/ }).default("http://localhost:5173"),

  // Email is optional: without SMTP_HOST the app works, but sends no emails.
  SMTP_HOST: optional(z.string()),
  SMTP_PORT: optional(z.coerce.number().int().positive()).transform((port) => port ?? 587),
  SMTP_USER: optional(z.string()),
  SMTP_PASSWORD: optional(z.string()),
  EMAIL_FROM: optional(z.string()), // e.g. NexusCRM <no-reply@example.com>

  // Payments are optional too: without keys the app works, but nobody can upgrade.
  // Only test keys are accepted, so this version can never charge real money.
  RAZORPAY_KEY_ID: optional(z.string().startsWith("rzp_test_", "must be a TEST key (rzp_test_...)")),
  RAZORPAY_KEY_SECRET: optional(z.string()),
  // Chosen by us when the webhook is created in the Razorpay dashboard. Not the key secret.
  RAZORPAY_WEBHOOK_SECRET: optional(z.string().min(16, "must be at least 16 characters")),
})
  .refine((value) => !value.SMTP_HOST || value.EMAIL_FROM, { path: ["EMAIL_FROM"], message: "is required when SMTP_HOST is set" })
  .refine((value) => !value.SMTP_USER === !value.SMTP_PASSWORD, { path: ["SMTP_PASSWORD"], message: "SMTP_USER and SMTP_PASSWORD belong together" })
  .refine((value) => !value.RAZORPAY_KEY_ID === !value.RAZORPAY_KEY_SECRET, {
    path: ["RAZORPAY_KEY_SECRET"],
    message: "RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET belong together",
  });

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  // Print only variable names and problems, never the values (they may be secrets).
  const problems = parsed.error.issues
    .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
    .join("\n");
  console.error(`Invalid environment configuration:\n${problems}`);
  process.exit(1);
}

if (parsed.data.NODE_ENV === "production" && parsed.data.BCRYPT_ROUNDS < 10) {
  console.error("Invalid environment configuration:\n  - BCRYPT_ROUNDS: must be at least 10 in production");
  process.exit(1);
}

export const env = Object.freeze({
  ...parsed.data,
  isProduction: parsed.data.NODE_ENV === "production",
  isTest: parsed.data.NODE_ENV === "test",
});
