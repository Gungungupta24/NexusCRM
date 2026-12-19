// Password reset by email, and ending older sessions (real app, test database, fake SMTP).
import { emails } from "../helpers/fakeSmtp.js"; // FIRST: sets SMTP_* before config/env.js loads
import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { env } from "../../src/config/env.js";
import { prisma } from "../../src/config/prisma.js";
import { pendingResetEmails } from "../../src/modules/auth/passwordReset.service.js";
import { createOrganization, DEFAULT_PASSWORD, FRONTEND_ORIGIN, registerAndLogin, send } from "../helpers/factories.js";
import { assertSafeTestDatabase, disconnectDatabase, resetDatabase } from "../helpers/testDb.js";

const app = createApp();
const NEW_PASSWORD = "N3w-password!";

const post = (path, body) => request(app).post(path).set("Origin", FRONTEND_ORIGIN).send(body);
const requestReset = (email) => post("/api/v1/auth/password-reset/request", { email });
const confirmReset = (token, password = NEW_PASSWORD) => post("/api/v1/auth/password-reset/confirm", { token, password });
const login = (email, password) => post("/api/v1/auth/login", { email, password });
const settled = () => Promise.all([...pendingResetEmails]);

// The link from the last email sent to `email` (the body is quoted-printable encoded).
function tokenFromEmail(email) {
  const sent = emails.filter((message) => message.to.includes(email)).at(-1);
  const body = sent.raw.replace(/=\r?\n/g, "").replace(/=3D/g, "=");
  return body.match(/\/reset-password#token=([A-Za-z0-9_-]{43})/)[1];
}

async function resetToken(email) {
  await requestReset(email);
  await settled();
  return tokenFromEmail(email);
}

beforeAll(() => assertSafeTestDatabase());
beforeEach(async () => {
  emails.length = 0;
  await resetDatabase();
});
afterAll(() => disconnectDatabase());

describe("POST /auth/password-reset/request", () => {
  it("answers the same for known and unknown emails, and emails only real accounts", async () => {
    const { user } = await registerAndLogin(app);

    const known = await requestReset(user.email.toUpperCase());
    const unknown = await requestReset("nobody@example.test");
    await settled();

    expect(known.status).toBe(202);
    expect(unknown.status).toBe(202);
    expect(unknown.body).toEqual(known.body);
    expect(emails.map((message) => message.to)).toEqual([[user.email]]);

    // The link points at the frontend and the database holds only the token's hash.
    const token = tokenFromEmail(user.email);
    expect(emails[0].raw.replace(/=\r?\n/g, "").replace(/=3D/g, "=")).toContain(`${env.APP_URL}/reset-password#token=${token}`);
    const stored = await prisma.passwordResetToken.findMany();
    expect(stored).toHaveLength(1);
    expect(stored[0].tokenHash).not.toContain(token);
  });

  it("rejects an invalid email with 400", async () => {
    const res = await requestReset("not-an-email");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });
});

describe("POST /auth/password-reset/confirm", () => {
  it("sets the new password, logs the caller in and ends every older session", async () => {
    const { agent: oldSession, user } = await registerAndLogin(app);
    const organization = await createOrganization(oldSession);
    const token = await resetToken(user.email);

    const res = await confirmReset(token);
    expect(res.status).toBe(200);
    expect(res.body.data.user).toEqual(expect.objectContaining({ id: user.id, email: user.email }));
    expect(res.body.data.user).not.toHaveProperty("tokenVersion");
    const cookie = res.headers["set-cookie"].find((value) => value.startsWith("nexus_session="));
    expect(cookie).toMatch(/HttpOnly/i);

    // Old password refused, new one accepted.
    expect((await login(user.email, DEFAULT_PASSWORD)).status).toBe(401);
    expect((await login(user.email, NEW_PASSWORD)).status).toBe(200);

    // The session from before the reset is dead, on plain and on tenant routes.
    expect((await oldSession.get("/api/v1/auth/me")).status).toBe(401);
    const tenantRes = await oldSession.get(`/api/v1/organizations/${organization.id}/customers`);
    expect(tenantRes.status).toBe(401);
    expect(tenantRes.body.error.code).toBe("UNAUTHORIZED");
    expect((await send(oldSession, "post", "/api/v1/organizations", { name: "Another" })).status).toBe(401);

    // The session from the reset works on both.
    const fresh = request(app);
    expect((await fresh.get("/api/v1/auth/me").set("Cookie", cookie)).status).toBe(200);
    expect((await fresh.get(`/api/v1/organizations/${organization.id}/customers`).set("Cookie", cookie)).status).toBe(200);
  });

  it("accepts each link once, only the newest link, and not after it expired", async () => {
    const { user } = await registerAndLogin(app);

    const older = await resetToken(user.email);
    const newer = await resetToken(user.email);
    expect(newer).not.toBe(older);
    const olderRes = await confirmReset(older);
    expect(olderRes.status).toBe(400);
    expect(olderRes.body.error.code).toBe("INVALID_RESET_TOKEN");

    expect((await confirmReset(newer)).status).toBe(200);
    expect((await confirmReset(newer, "Another-pass1")).body.error.code).toBe("INVALID_RESET_TOKEN");

    const expired = await resetToken(user.email);
    await prisma.passwordResetToken.updateMany({ where: { usedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await confirmReset(expired)).body.error.code).toBe("INVALID_RESET_TOKEN");
    expect((await confirmReset("x".repeat(43))).body.error.code).toBe("INVALID_RESET_TOKEN");

    // Only the first successful reset changed the password.
    expect((await login(user.email, NEW_PASSWORD)).status).toBe(200);
  });

  it("refuses a weak password without using up the link", async () => {
    const { user } = await registerAndLogin(app);
    const token = await resetToken(user.email);

    const weak = await confirmReset(token, "short");
    expect(weak.status).toBe(400);
    expect(weak.body.error.code).toBe("VALIDATION_ERROR");
    expect(weak.body.error.details).toEqual(expect.arrayContaining([expect.objectContaining({ path: "password" })]));

    expect((await confirmReset(token)).status).toBe(200);
  });

  it("lets only one of two simultaneous requests use a link", async () => {
    const { user } = await registerAndLogin(app);
    const token = await resetToken(user.email);

    const results = await Promise.all([confirmReset(token, "First-pass1"), confirmReset(token, "Second-pass2")]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 400]);

    const winner = results[0].status === 200 ? "First-pass1" : "Second-pass2";
    expect((await login(user.email, winner)).status).toBe(200);
    expect((await prisma.user.findUnique({ where: { id: user.id } })).tokenVersion).toBe(1);
  }, 30_000);
});

describe("session token version", () => {
  it("still accepts sessions issued before token versions existed (no `ver` claim)", async () => {
    const { user } = await registerAndLogin(app);
    const legacy = jwt.sign({}, env.JWT_SECRET, {
      algorithm: "HS256",
      subject: user.id,
      issuer: "nexuscrm-api",
      audience: "nexuscrm-web",
      expiresIn: 60,
    });

    const res = await request(app).get("/api/v1/auth/me").set("Cookie", `nexus_session=${legacy}`);
    expect(res.status).toBe(200);
  });
});
