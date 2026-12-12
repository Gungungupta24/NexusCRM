// Test database safety + reset helpers.
//
// Integration tests DELETE ALL DATA between tests, so before touching anything we
// prove that we are connected to the dedicated test database, not the development one.
import { existsSync, readFileSync } from "node:fs";
import { parse } from "dotenv";
import { prisma } from "../../src/config/prisma.js";

const PLACEHOLDER_HOST = "localhost";

function databaseIdentity(url) {
  const parsed = new URL(url);
  return `${parsed.hostname}${parsed.pathname}`.toLowerCase(); // host + database name
}

export function assertSafeTestDatabase() {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("Refusing to run integration tests: NODE_ENV is not 'test'.");
  }
  if (!existsSync(".env.test")) {
    throw new Error(
      "Integration tests need backend/.env.test with DATABASE_URL and DIRECT_URL of a SEPARATE test " +
        "database (e.g. a Neon branch named 'test'). Then run: npm run test:db:migrate",
    );
  }

  const testIdentity = databaseIdentity(process.env.DATABASE_URL);
  if (testIdentity.startsWith(PLACEHOLDER_HOST)) {
    throw new Error("backend/.env.test does not define DATABASE_URL.");
  }

  // Compare against every database configured for development.
  if (existsSync(".env")) {
    const devEnv = parse(readFileSync(".env"));
    for (const key of ["DATABASE_URL", "DIRECT_URL"]) {
      if (devEnv[key] && databaseIdentity(devEnv[key]) === testIdentity) {
        throw new Error(`Refusing to run: the test DATABASE_URL points at the development database (${key} in .env).`);
      }
    }
  }
}

// Every application table. TRUNCATE ... CASCADE empties them in one statement,
// regardless of foreign keys. NEVER call this outside the guarded test setup.
const TABLES = [
  "AuditLog",
  "ProcessedWebhookEvent",
  "Payment",
  "Subscription",
  "Notification",
  "Task",
  "Deal",
  "Lead",
  "CustomerNote",
  "Customer",
  "Invitation",
  "OrganizationMember",
  "Organization",
  "User",
];

export async function resetDatabase() {
  assertSafeTestDatabase();
  const tableList = TABLES.map((table) => `"${table}"`).join(", ");
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tableList} CASCADE`);
}

export async function disconnectDatabase() {
  await prisma.$disconnect();
}
