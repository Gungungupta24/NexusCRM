import { existsSync, readFileSync } from "node:fs";
import { parse } from "dotenv";
import { defineConfig } from "vitest/config";

// Integration tests use a SEPARATE database configured in backend/.env.test
// (a Neon "test" branch). Its values override the placeholders below.
// tests/helpers/testDb.js refuses to run if it points at the development database.
const testEnvFile = existsSync(".env.test") ? parse(readFileSync(".env.test")) : {};

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.js"],
    // Integration test files share one database, so run files one at a time.
    fileParallelism: false,
    // Remote database round trips (~250 ms each) make integration tests slower.
    testTimeout: 60_000,
    hookTimeout: 60_000,
    env: {
      // Placeholders: enough for src/config/env.js to validate. Unit tests mock Prisma
      // and Redis, so nothing ever connects to these.
      DATABASE_URL: "postgresql://test:test@localhost:5432/nexuscrm_test",
      DIRECT_URL: "postgresql://test:test@localhost:5432/nexuscrm_test",
      REDIS_URL: "redis://localhost:6379",
      CORS_ORIGINS: "http://localhost:5173",
      JWT_SECRET: "test-only-secret-that-is-at-least-32-characters-long",
      BCRYPT_ROUNDS: "4",
      RATE_LIMIT_ENABLED: "false", // every test request comes from one IP; rateLimit.test.js enables it
      SMTP_HOST: "", // never send real emails from tests, even if .env configures SMTP
      // Never the real keys from .env. tests/helpers/fakeRazorpay.js answers instead of Razorpay.
      RAZORPAY_KEY_ID: "rzp_test_unit",
      RAZORPAY_KEY_SECRET: "fake-key-secret",
      RAZORPAY_WEBHOOK_SECRET: "fake-webhook-secret",
      ...testEnvFile,
      NODE_ENV: "test",
    },
  },
});
