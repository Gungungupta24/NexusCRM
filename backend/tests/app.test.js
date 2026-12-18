// Day 1 tests: health check, 404 handling, invalid JSON, CORS.
// Prisma and Redis are replaced with mocks so these tests need no real services.
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/config/prisma.js", () => ({
  prisma: { $queryRaw: vi.fn() },
}));
vi.mock("../src/config/redis.js", () => ({
  redis: { ping: vi.fn() },
}));

const { prisma } = await import("../src/config/prisma.js");
const { redis } = await import("../src/config/redis.js");
const { createApp } = await import("../src/app.js");
const { loggablePath } = await import("../src/middleware/errorHandler.js");

const app = createApp();

beforeEach(() => {
  vi.mocked(prisma.$queryRaw).mockReset().mockResolvedValue([{ "?column?": 1 }]);
  vi.mocked(redis.ping).mockReset().mockResolvedValue("PONG");
});

describe("GET /api/v1/health", () => {
  it("returns 200 when PostgreSQL and Redis are both up", async () => {
    const res = await request(app).get("/api/v1/health");

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe("ok");
    expect(res.body.data.checks.database.status).toBe("up");
    expect(res.body.data.checks.redis.status).toBe("up");
  });

  it("returns 503 when Redis is down", async () => {
    vi.mocked(redis.ping).mockRejectedValue(new Error("ECONNREFUSED"));

    const res = await request(app).get("/api/v1/health");

    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
    expect(res.body.data.status).toBe("degraded");
    expect(res.body.data.checks.database.status).toBe("up");
    expect(res.body.data.checks.redis.status).toBe("down");
  });

  it("returns 503 when PostgreSQL is down", async () => {
    vi.mocked(prisma.$queryRaw).mockRejectedValue(new Error("connection refused"));

    const res = await request(app).get("/api/v1/health");

    expect(res.status).toBe(503);
    expect(res.body.data.checks.database.status).toBe("down");
  });

  it("/live answers without touching PostgreSQL or Redis (keeps a free database asleep)", async () => {
    vi.mocked(prisma.$queryRaw).mockRejectedValue(new Error("connection refused"));
    vi.mocked(redis.ping).mockRejectedValue(new Error("ECONNREFUSED"));

    const res = await request(app).get("/api/v1/health/live");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: { status: "ok" } });
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(redis.ping).not.toHaveBeenCalled();
  });
});

describe("error handling", () => {
  it("returns a JSON 404 for unknown routes", async () => {
    const res = await request(app).get("/api/v1/does-not-exist");

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      success: false,
      error: { code: "NOT_FOUND", message: "Route GET /api/v1/does-not-exist not found" },
    });
  });

  it("returns 400 INVALID_JSON for a malformed JSON body", async () => {
    const res = await request(app)
      .post("/api/v1/health")
      .set("Content-Type", "application/json")
      .send("{bad json");

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_JSON");
  });

  it("returns 413 for a body over the size limit", async () => {
    const res = await request(app)
      .post("/api/v1/health")
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ data: "x".repeat(200 * 1024) }));

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe("PAYLOAD_TOO_LARGE");
  });
});

describe("error logs", () => {
  it("leave out query strings and invite tokens", () => {
    const token = "A".repeat(43);
    expect(loggablePath(`/api/v1/invitations/${token}/accept`)).toBe("/api/v1/invitations/[token]/accept");
    expect(loggablePath("/api/v1/organizations/x/customers?search=kavya@example.com")).toBe("/api/v1/organizations/x/customers");
    // An organization's invitation ids (UUIDs) stay readable: they are not secret.
    const revoke = "/api/v1/organizations/x/invitations/0193f1c2-7a6b-7c3d-9e8f-0a1b2c3d4e5f/revoke";
    expect(loggablePath(revoke)).toBe(revoke);
  });
});

describe("security headers and CORS", () => {
  it("sets Helmet headers and hides X-Powered-By", async () => {
    const res = await request(app).get("/api/v1/health");

    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });

  it("allows the configured frontend origin with credentials", async () => {
    const res = await request(app).get("/api/v1/health").set("Origin", "http://localhost:5173");

    expect(res.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
    expect(res.headers["access-control-allow-credentials"]).toBe("true");
  });

  it("does not grant CORS access to other origins", async () => {
    const res = await request(app).get("/api/v1/health").set("Origin", "https://evil.test");

    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });
});

describe("phone numbers (customers and leads)", () => {
  it("accepts what people type and refuses what isn't a phone number", async () => {
    const { optionalPhone } = await import("../src/utils/schemas.js");
    for (const ok of ["+91 98765 43210", "(022) 2345-6789", "080.2345.6789", "1234567", "+123456789012345", "  98765 43210  "]) {
      expect(optionalPhone.safeParse(ok).success, ok).toBe(true);
    }
    for (const bad of ["abc", "123456", "+1234567890123456", "98765+43210", "98765 4321x", "++919876543210"]) {
      expect(optionalPhone.safeParse(bad).success, bad).toBe(false);
    }
    expect(optionalPhone.parse("")).toBeNull(); // an emptied field is "no phone"
    expect(optionalPhone.parse(" +91 98765 43210 ")).toBe("+91 98765 43210"); // stored as typed, trimmed
  });
});
