// Redis-based rate limiting.
import { clearTestKeys, closeTestRedis, rawRedis, testKeys, withoutRedis } from "../helpers/testRedis.js";
import "../helpers/enableRateLimit.js";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { redis } from "../../src/config/redis.js";
import { FRONTEND_ORIGIN, registerAndLogin } from "../helpers/factories.js";
import { assertSafeTestDatabase, disconnectDatabase, resetDatabase } from "../helpers/testDb.js";

const app = createApp();

beforeAll(async () => {
  assertSafeTestDatabase();
  await redis.connect();
  await resetDatabase();
});
beforeEach(() => clearTestKeys());
afterAll(async () => {
  await closeTestRedis();
  redis.disconnect();
  await disconnectDatabase();
});

const login = (email, headers = {}) =>
  request(app).post("/api/v1/auth/login").set({ Origin: FRONTEND_ORIGIN, ...headers }).send({ email, password: "wrong-password" });

describe("rate limiting", () => {
  it("blocks the 11th login attempt for one account, but not other accounts", async () => {
    const first = await login("victim@example.test");
    expect(first.status).toBe(401);
    expect(first.headers).toMatchObject({ "ratelimit-limit": "10", "ratelimit-remaining": "9" });

    // Simultaneous requests: every one must be counted.
    const statuses = (await Promise.all(Array.from({ length: 12 }, () => login("victim@example.test")))).map((res) => res.status);
    expect(statuses.filter((s) => s === 401)).toHaveLength(9);
    expect(statuses.filter((s) => s === 429)).toHaveLength(3);

    // Neither a different spelling nor a forged proxy header gets around it.
    const blocked = await login(" VICTIM@example.test ", { "X-Forwarded-For": "198.51.100.9" });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatchObject({ code: "RATE_LIMITED", details: { retryAfterSeconds: expect.any(Number) } });
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);

    expect((await login("someone.else@example.test")).status).toBe(401);
    expect((await testKeys()).join()).not.toContain("victim"); // no emails in key names
  });

  it("limits password guesses per account even when every attempt comes from another IP", async () => {
    // As behind Cloudflare: each request arrives with a different address.
    const proxied = createApp();
    proxied.set("trust proxy", 1);
    const from = (n, email) =>
      request(proxied)
        .post("/api/v1/auth/login")
        .set({ Origin: FRONTEND_ORIGIN, "X-Forwarded-For": `198.51.100.${n}` })
        .send({ email, password: "wrong-password" });

    for (let n = 1; n <= 50; n += 1) expect((await from(n, "target@example.test")).status).toBe(401);
    const blocked = await from(51, "target@example.test");
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(15 * 60); // the hour-long window
    expect((await from(52, "other@example.test")).status).toBe(401);
  }, 120_000);

  it("starts a new window when the old one expires", async () => {
    for (let i = 0; i < 10; i += 1) await login("again@example.test");
    expect((await login("again@example.test")).status).toBe(429);
    for (const key of await testKeys()) await rawRedis().pexpire(key, 1);
    expect((await login("again@example.test")).status).toBe(401);
  });

  it("limits registrations per IP and API requests per user", async () => {
    const { agent, user } = await registerAndLogin(app);
    const me = await agent.get("/api/v1/auth/me");
    expect(me.headers["ratelimit-limit"]).toBe("300");
    const keys = (await testKeys()).join();
    expect(keys).toContain("ratelimit:register:ip:");
    expect(keys).toContain(`ratelimit:api:user:${user.id}`);
    expect((await request(app).get("/api/v1/health")).headers["ratelimit-limit"]).toBeUndefined();
  });

  it("lets requests through when Redis is down", async () => {
    await withoutRedis(redis, async () => {
      expect((await login("victim@example.test")).status).toBe(401);
    });
  });
});
