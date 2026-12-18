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
  // Run the BullMQ workers inside the API process (server.js) instead of a separate worker.js,
  // for hosting plans without a free background worker. Running both is safe (each job is taken
  // once), only wasteful.
  RUN_WORKER_IN_API: z.stringbool().default(false),
  // Production: the same random value as PROXY_SECRET in the Vercel project. The API then answers
  // only requests that came through the frontend, and rate limits see the visitor's real IP
  // (middleware/proxyGate.js). Unset in development and tests.
  PROXY_SECRET: optional(z.string().min(32, "must be at least 32 characters")),
  // TEMPORARY diagnostic: GET /api/v1/debug/forwarding shows the caller which forwarding headers
  // reached the API (behind the proxy gate). Turn on only to measure, then off again.
  DEBUG_FORWARDING: z.stringbool().default(false),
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

// Production must not run on development defaults: a forgotten CORS_ORIGINS would refuse every
// request from the real site, a forgotten APP_URL would put localhost links into emails.
if (parsed.data.NODE_ENV === "production") {
  const isLocal = (url) => /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(url);
  const problems = [];
  if (parsed.data.BCRYPT_ROUNDS < 10) problems.push("BCRYPT_ROUNDS: must be at least 10 in production");
  if (!process.env.APP_URL || isLocal(parsed.data.APP_URL) || !parsed.data.APP_URL.startsWith("https://")) {
    problems.push("APP_URL: set the public https URL of the frontend");
  }
  if (!process.env.CORS_ORIGINS || parsed.data.CORS_ORIGINS.some((origin) => isLocal(origin) || !origin.startsWith("https://"))) {
    problems.push("CORS_ORIGINS: set the public https origin(s) of the frontend, no localhost");
  }
  if (problems.length > 0) {
    console.error(`Invalid environment configuration:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
    process.exit(1);
  }
  if (!parsed.data.PROXY_SECRET) {
    console.warn("[env] PROXY_SECRET is not set: the API also answers direct requests, and per-IP rate limits see proxy addresses");
  }
  // Neon's pooled host ends its first label with "-pooler"; other Postgres hosts may differ.
  if (!/^[^.]+-pooler\./.test(new URL(parsed.data.DATABASE_URL).hostname)) {
    console.warn("[env] DATABASE_URL is not a Neon -pooler host: fine for other providers, but on Neon use the pooled URL");
  }
}

export const env = Object.freeze({
  ...parsed.data,
  isProduction: parsed.data.NODE_ENV === "production",
  isTest: parsed.data.NODE_ENV === "test",
});
