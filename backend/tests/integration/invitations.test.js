// Employee onboarding via single-use invite links.
import { createHash } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { prisma } from "../../src/config/prisma.js";
import {
  addMember,
  createOrganization,
  FRONTEND_ORIGIN,
  inviteMember,
  registerAndLogin,
  uniqueEmail,
} from "../helpers/factories.js";
import { assertSafeTestDatabase, disconnectDatabase, resetDatabase } from "../helpers/testDb.js";

const app = createApp();
let admin, employee, outsider, org, otherOrg;

beforeAll(() => assertSafeTestDatabase());
afterAll(() => disconnectDatabase());

beforeEach(async () => {
  await resetDatabase();
  admin = await registerAndLogin(app, { name: "Asha Admin" });
  employee = await registerAndLogin(app, { name: "Eli Employee" });
  outsider = await registerAndLogin(app, { name: "Omar Outsider" });
  org = await createOrganization(admin.agent, "Org A");
  otherOrg = await createOrganization(outsider.agent, "Org B");
  await addMember(org.id, employee.user.id, { role: "EMPLOYEE" });
});

const invitationsUrl = (organizationId) => `/api/v1/organizations/${organizationId}/invitations`;
const preview = (token) => request(app).get(`/api/v1/invitations/${token}`);
const accept = (agent, token) => agent.post(`/api/v1/invitations/${token}/accept`).set("Origin", FRONTEND_ORIGIN);
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

describe("creating invitations (admin)", () => {
  it("returns a one-time token and stores only its SHA-256 hash, valid for 48h", async () => {
    const email = uniqueEmail("new.hire");
    const { invitation, token } = await inviteMember(admin.agent, org.id, { email: email.toUpperCase() });

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(invitation).toMatchObject({ email, role: "EMPLOYEE" }); // email normalised
    expect(invitation).not.toHaveProperty("tokenHash");

    const row = await prisma.invitation.findUnique({ where: { id: invitation.id } });
    expect(row.tokenHash).toBe(sha256(token));
    expect(row.tokenHash).not.toContain(token);
    const hours = (row.expiresAt - row.createdAt) / 3_600_000;
    expect(hours).toBeGreaterThan(47.9);
    expect(hours).toBeLessThan(48.1);

    const audit = await prisma.auditLog.findFirst({ where: { action: "invitation.created", entityId: invitation.id } });
    expect(JSON.stringify(audit.metadata)).not.toContain(token);
  });

  it("is admin-only and tenant-isolated", async () => {
    const asEmployee = await employee.agent
      .post(invitationsUrl(org.id))
      .set("Origin", FRONTEND_ORIGIN)
      .send({ email: uniqueEmail() });
    const asOutsider = await outsider.agent
      .post(invitationsUrl(org.id))
      .set("Origin", FRONTEND_ORIGIN)
      .send({ email: uniqueEmail() });

    expect(asEmployee.status).toBe(403);
    expect(asOutsider.status).toBe(404);
    expect(await prisma.invitation.count()).toBe(0);
  });

  it("validates email and role", async () => {
    const send = (body) => admin.agent.post(invitationsUrl(org.id)).set("Origin", FRONTEND_ORIGIN).send(body);
    expect((await send({ email: "not-an-email" })).status).toBe(400);
    expect((await send({ email: uniqueEmail(), role: "OWNER" })).status).toBe(400);
  });

  it("rejects inviting an existing active or deactivated member", async () => {
    const active = await admin.agent
      .post(invitationsUrl(org.id))
      .set("Origin", FRONTEND_ORIGIN)
      .send({ email: employee.user.email });
    expect(active.status).toBe(409);
    expect(active.body.error.code).toBe("ALREADY_MEMBER");

    await prisma.organizationMember.updateMany({ where: { userId: employee.user.id }, data: { isActive: false } });
    const deactivated = await admin.agent
      .post(invitationsUrl(org.id))
      .set("Origin", FRONTEND_ORIGIN)
      .send({ email: employee.user.email });
    expect(deactivated.status).toBe(409);
    expect(deactivated.body.error.code).toBe("MEMBER_DEACTIVATED");
  });

  it("re-inviting the same email revokes the previous pending link", async () => {
    const email = uniqueEmail();
    const first = await inviteMember(admin.agent, org.id, { email });
    const second = await inviteMember(admin.agent, org.id, { email });

    expect((await preview(first.token)).body.error.code).toBe("INVITATION_REVOKED");
    expect((await preview(second.token)).status).toBe(200);

    const list = await admin.agent.get(invitationsUrl(org.id));
    expect(list.body.data.invitations.map((i) => i.id)).toEqual([second.invitation.id]);
  });
});

describe("listing and revoking (admin)", () => {
  it("lists only pending invitations of this organization", async () => {
    const pending = await inviteMember(admin.agent, org.id);
    const expired = await inviteMember(admin.agent, org.id);
    await prisma.invitation.update({ where: { id: expired.invitation.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await inviteMember(outsider.agent, otherOrg.id);

    const res = await admin.agent.get(invitationsUrl(org.id));
    expect(res.status).toBe(200);
    expect(res.body.data.invitations.map((i) => i.id)).toEqual([pending.invitation.id]);
    expect(res.body.data.invitations[0].invitedBy.user.name).toBe("Asha Admin");

    expect((await employee.agent.get(invitationsUrl(org.id))).status).toBe(403);
  });

  it("revoking makes the link unusable; revoking twice or across tenants fails", async () => {
    const { invitation, token } = await inviteMember(admin.agent, org.id);
    const revokeUrl = (organizationId) => `${invitationsUrl(organizationId)}/${invitation.id}/revoke`;

    const crossTenant = await outsider.agent.post(revokeUrl(otherOrg.id)).set("Origin", FRONTEND_ORIGIN);
    expect(crossTenant.status).toBe(404);

    const revoked = await admin.agent.post(revokeUrl(org.id)).set("Origin", FRONTEND_ORIGIN);
    expect(revoked.status).toBe(200);
    expect(revoked.body.data.invitation.revokedAt).toBeTruthy();

    const again = await admin.agent.post(revokeUrl(org.id)).set("Origin", FRONTEND_ORIGIN);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("INVITATION_NOT_PENDING");

    const view = await preview(token);
    expect(view.status).toBe(410);
    expect(view.body.error.code).toBe("INVITATION_REVOKED");
  });
});

describe("preview and accept (invitee)", () => {
  it("full flow: preview without login, register with the invited email, accept, enter the org", async () => {
    const email = uniqueEmail("new.hire");
    const { token } = await inviteMember(admin.agent, org.id, { email });

    const view = await preview(token);
    expect(view.status).toBe(200);
    expect(view.body.data.invitation).toMatchObject({
      organization: { name: "Org A" },
      email,
      role: "EMPLOYEE",
      invitedByName: "Asha Admin",
      accountExists: false,
    });
    expect(view.body.data.invitation.organization).not.toHaveProperty("id");

    const invitee = await registerAndLogin(app, { name: "New Hire", email });
    const accepted = await accept(invitee.agent, token);
    expect(accepted.status).toBe(201);
    expect(accepted.body.data).toMatchObject({ organization: { id: org.id }, membership: { role: "EMPLOYEE" } });

    const inside = await invitee.agent.get(`/api/v1/organizations/${org.id}`);
    expect(inside.status).toBe(200);
    expect(inside.body.data.membership.role).toBe("EMPLOYEE");

    // Single use: the link is dead afterwards.
    expect((await accept(invitee.agent, token)).body.error.code).toBe("INVITATION_USED");
    expect((await preview(token)).status).toBe(410);

    const row = await prisma.invitation.findFirst({ where: { email } });
    expect(row.acceptedAt).toBeTruthy();
  });

  it("an ADMIN invitation creates an ADMIN member", async () => {
    const email = uniqueEmail();
    const invitee = await registerAndLogin(app, { email });
    const { token } = await inviteMember(admin.agent, org.id, { email, role: "ADMIN" });

    expect((await preview(token)).body.data.invitation.accountExists).toBe(true);
    const res = await accept(invitee.agent, token);
    expect(res.body.data.membership.role).toBe("ADMIN");
  });

  it("requires login to accept", async () => {
    const { token } = await inviteMember(admin.agent, org.id);
    const res = await request(app).post(`/api/v1/invitations/${token}/accept`).set("Origin", FRONTEND_ORIGIN);
    expect(res.status).toBe(401);
  });

  it("rejects a user whose email differs from the invited one, leaving the link usable", async () => {
    const { token } = await inviteMember(admin.agent, org.id);

    const res = await accept(outsider.agent, token);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("INVITATION_EMAIL_MISMATCH");
    expect(await prisma.organizationMember.count({ where: { organizationId: org.id, userId: outsider.user.id } })).toBe(0);
    expect((await preview(token)).status).toBe(200);
  });

  it("unknown and malformed tokens are 404", async () => {
    const unknown = "A".repeat(43);
    expect((await preview(unknown)).status).toBe(404);
    expect((await preview("short")).status).toBe(404);
    expect((await accept(outsider.agent, unknown)).status).toBe(404);
  });

  it("expired links cannot be previewed or accepted", async () => {
    const email = uniqueEmail();
    const invitee = await registerAndLogin(app, { email });
    const { invitation, token } = await inviteMember(admin.agent, org.id, { email });
    await prisma.invitation.update({ where: { id: invitation.id }, data: { expiresAt: new Date(Date.now() - 1000) } });

    expect((await preview(token)).body.error.code).toBe("INVITATION_EXPIRED");
    const res = await accept(invitee.agent, token);
    expect(res.status).toBe(410);
    expect(res.body.error.code).toBe("INVITATION_EXPIRED");
  });

  it("two simultaneous accepts of the same link: exactly one membership is created", async () => {
    const email = uniqueEmail();
    const invitee = await registerAndLogin(app, { email });
    const { token } = await inviteMember(admin.agent, org.id, { email });

    const results = await Promise.all([accept(invitee.agent, token), accept(invitee.agent, token)]);

    expect(results.map((r) => r.status).sort()).toEqual([201, 410]);
    expect(await prisma.organizationMember.count({ where: { organizationId: org.id, userId: invitee.user.id } })).toBe(1);
  });
});
