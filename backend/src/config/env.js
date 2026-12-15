// Loads and validates environment variables ONCE at startup.
// If anything required is missing or malformed, the process exits immediately
// with a clear message instead of failing later in a confusing way.
import "dotenv/config";
import { z } from "zod";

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
