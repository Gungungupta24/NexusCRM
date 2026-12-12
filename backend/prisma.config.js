// Prisma CLI configuration (used by `prisma migrate`, `prisma generate`, `prisma db seed`).
// The CLI uses DIRECT_URL (non-pooled) because migrations need a direct session;
// the running app uses the pooled DATABASE_URL (see src/config/prisma.js).
import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "node prisma/seed.js",
  },
  datasource: {
    url: process.env.DIRECT_URL,
  },
});
