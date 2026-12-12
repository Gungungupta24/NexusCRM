// Authentication integration tests (real Express app + real test database).
import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { prisma } from "../../src/config/prisma.js";
import { DEFAULT_PASSWORD, FRONTEND_ORIGIN, registerAndLogin, uniqueEmail } from "../helpers/factories.js";
import { assertSafeTestDatabase, disconnectDatabase, resetDatabase } from "../helpers/testDb.js";

const app = createApp();
const SESSION_COOKIE = "nexus_session";

const post = (path) => request(app).post(path).set("Origin", FRONTEND_ORIGIN);
const sessionCookieOf = (res) => (res.headers["set-cookie"] ?? []).find((c) => c.startsWith(`${SESSION_COOKIE}=`));

beforeAll(() => assertSafeTestDatabase());
beforeEach(() => resetDatabase());
afterAll(() => disconnectDatabase());

describe("POST /auth/register", () => {
  it("creates the user, hashes the password, and sets an HttpOnly SameSite=Lax session cookie", async () => {
    const res = await post("/api/v1/auth/register").send({
      name: "Asha",
      email: "  Asha@Example.TEST ",
      password: DEFAULT_PASSWORD,
    });

    expect(res.status).toBe(201);
    expect(res.body.data.user).toMatchObject({ name: "Asha", email: "asha@example.test" });
    expect(res.body.data.user).not.toHaveProperty("passwordHash");

    const cookie = sessionCookieOf(res);
    expect(cookie).toBeDefined();
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);

    const stored = await prisma.user.findUnique({ where: { email: "asha@example.test" } });
    expect(stored.passwordHash).not.toBe(DEFAULT_PASSWORD);
    expect(stored.passwordHash).toMatch(/^\$2[aby]\$/); // bcrypt format
  });

  it("rejects a duplicate email, case-insensitively, with 409", async () => {
    await post("/api/v1/auth/register").send({ name: "One", email: "dup@example.test", password: DEFAULT_PASSWORD });
    const res = await post("/api/v1/auth/register").send({ name: "Two", email: "DUP@example.test", password: DEFAULT_PASSWORD });

    expect(res.status).toBe(409);
    expect(await prisma.user.count({ where: { email: "dup@example.test" } })).toBe(1);
  });

  it("rejects weak passwords and invalid emails with 400 VALIDATION_ERROR", async () => {
    const weak = await post("/api/v1/auth/register").send({ name: "Weak", email: uniqueEmail(), password: "short" });
    const badEmail = await post("/api/v1/auth/register").send({ name: "Bad", email: "not-an-email", password: DEFAULT_PASSWORD });
    const tooLong = await post("/api/v1/auth/register").send({ name: "Long", email: uniqueEmail(), password: `a1${"x".repeat(80)}` });

    for (const res of [weak, badEmail, tooLong]) {
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    }
    expect(await prisma.user.count()).toBe(0);
  });
});

describe("POST /auth/login", () => {
  beforeEach(async () => {
    await post("/api/v1/auth/register").send({ name: "Ravi", email: "ravi@example.test", password: DEFAULT_PASSWORD });
  });

  it("logs in with correct credentials and sets the session cookie", async () => {
    const res = await post("/api/v1/auth/login").send({ email: "RAVI@example.test", password: DEFAULT_PASSWORD });

    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe("ravi@example.test");
    expect(sessionCookieOf(res)).toBeDefined();
  });

  it("returns the SAME 401 for a wrong password and an unknown email (no user enumeration)", async () => {
    const wrongPassword = await post("/api/v1/auth/login").send({ email: "ravi@example.test", password: "Wrong-pass-1" });
    const unknownEmail = await post("/api/v1/auth/login").send({ email: "nobody@example.test", password: "Wrong-pass-1" });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body).toEqual(unknownEmail.body);
    expect(sessionCookieOf(wrongPassword)).toBeUndefined();
  });
});

describe("GET /auth/me and session handling", () => {
  it("returns the current user and their active memberships", async () => {
    const { agent } = await registerAndLogin(app, { name: "Neha" });
    await agent.post("/api/v1/organizations").set("Origin", FRONTEND_ORIGIN).send({ name: "Neha Org" });

    const res = await agent.get("/api/v1/auth/me");

    expect(res.status).toBe(200);
    expect(res.body.data.user.name).toBe("Neha");
    expect(res.body.data.memberships).toHaveLength(1);
    expect(res.body.data.memberships[0]).toMatchObject({ role: "ADMIN", organization: { name: "Neha Org" } });
  });

  it("rejects requests without a session cookie", async () => {
    const res = await request(app).get("/api/v1/auth/me");
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("UNAUTHORIZED");
  });

  it("rejects forged, expired and 'alg: none' tokens", async () => {
    const { user } = await registerAndLogin(app);
    const claims = { sub: user.id, iss: "nexuscrm-api", aud: "nexuscrm-web" };

    const forged = jwt.sign(claims, "a-completely-different-secret-of-sufficient-length");
    const expired = jwt.sign({ ...claims, exp: Math.floor(Date.now() / 1000) - 60 }, process.env.JWT_SECRET);
    const algNone = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString("base64url")}.${Buffer.from(
      JSON.stringify(claims),
    ).toString("base64url")}.`;

    for (const token of [forged, expired, algNone]) {
      const res = await request(app).get("/api/v1/auth/me").set("Cookie", `${SESSION_COOKIE}=${token}`);
      expect(res.status).toBe(401);
    }
  });

  it("logout clears the cookie, after which /me is rejected", async () => {
    const { agent } = await registerAndLogin(app);

    const logout = await agent.post("/api/v1/auth/logout").set("Origin", FRONTEND_ORIGIN);
    expect(logout.status).toBe(200);
    expect(sessionCookieOf(logout)).toMatch(/Expires=Thu, 01 Jan 1970/);

    const me = await agent.get("/api/v1/auth/me");
    expect(me.status).toBe(401);
  });
});
