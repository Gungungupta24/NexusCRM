// Employee management: list members, deactivate/activate, and the safety rules.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { prisma } from "../../src/config/prisma.js";
import { addMember, createOrganization, FRONTEND_ORIGIN, registerAndLogin } from "../helpers/factories.js";
import { assertSafeTestDatabase, disconnectDatabase, resetDatabase } from "../helpers/testDb.js";

const app = createApp();
let admin, employee, outsider, org, otherOrg, employeeMember, adminMemberId;

beforeAll(() => assertSafeTestDatabase());
afterAll(() => disconnectDatabase());

beforeEach(async () => {
  await resetDatabase();
  admin = await registerAndLogin(app, { name: "Asha Admin" });
  employee = await registerAndLogin(app, { name: "Eli Employee" });
  outsider = await registerAndLogin(app, { name: "Omar Outsider" });

  org = await createOrganization(admin.agent, "Org A");
  otherOrg = await createOrganization(outsider.agent, "Org B");
  employeeMember = await addMember(org.id, employee.user.id, { role: "EMPLOYEE" });
  adminMemberId = org.membership.memberId;
});

const membersUrl = (organizationId) => `/api/v1/organizations/${organizationId}/members`;
const setActive = (agent, organizationId, memberId, isActive) =>
  agent.patch(`${membersUrl(organizationId)}/${memberId}`).set("Origin", FRONTEND_ORIGIN).send({ isActive });

describe("GET /organizations/:id/members", () => {
  it("lists members with user details, admins first", async () => {
    const res = await admin.agent.get(membersUrl(org.id));

    expect(res.status).toBe(200);
    const { members } = res.body.data;
    expect(members.map((m) => [m.role, m.user.name])).toEqual([
      ["ADMIN", "Asha Admin"],
      ["EMPLOYEE", "Eli Employee"],
    ]);
    expect(members[1]).toMatchObject({ id: employeeMember.id, isActive: true, user: { email: employee.user.email } });
    expect(members[0].user).not.toHaveProperty("passwordHash");
  });

  it("filters by status", async () => {
    await setActive(admin.agent, org.id, employeeMember.id, false);

    const active = await admin.agent.get(`${membersUrl(org.id)}?status=active`);
    const inactive = await admin.agent.get(`${membersUrl(org.id)}?status=inactive`);
    const invalid = await admin.agent.get(`${membersUrl(org.id)}?status=weird`);

    expect(active.body.data.members.map((m) => m.id)).toEqual([adminMemberId]);
    expect(inactive.body.data.members.map((m) => m.id)).toEqual([employeeMember.id]);
    expect(invalid.status).toBe(400);
  });

  it("is admin-only (employee gets 403) and tenant-isolated (outsider gets 404)", async () => {
    expect((await employee.agent.get(membersUrl(org.id))).status).toBe(403);
    expect((await outsider.agent.get(membersUrl(org.id))).status).toBe(404);
  });
});

describe("PATCH /organizations/:id/members/:memberId", () => {
  it("deactivation blocks the employee immediately, reactivation restores access, both audited", async () => {
    const off = await setActive(admin.agent, org.id, employeeMember.id, false);
    expect(off.status).toBe(200);
    expect(off.body.data.member).toMatchObject({ id: employeeMember.id, isActive: false });

    const blocked = await employee.agent.get(`/api/v1/organizations/${org.id}`);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe("MEMBERSHIP_INACTIVE");

    const on = await setActive(admin.agent, org.id, employeeMember.id, true);
    expect(on.status).toBe(200);
    expect((await employee.agent.get(`/api/v1/organizations/${org.id}`)).status).toBe(200);

    const actions = await prisma.auditLog.findMany({
      where: { organizationId: org.id, entityType: "MEMBER", entityId: employeeMember.id },
      orderBy: { createdAt: "asc" },
    });
    expect(actions.map((a) => a.action)).toEqual(["member.deactivated", "member.activated"]);
    expect(actions[0].userId).toBe(admin.user.id);
  });

  it("is idempotent: repeating a deactivation changes nothing and writes no extra audit entry", async () => {
    await setActive(admin.agent, org.id, employeeMember.id, false);
    const again = await setActive(admin.agent, org.id, employeeMember.id, false);

    expect(again.status).toBe(200);
    expect(await prisma.auditLog.count({ where: { entityType: "MEMBER", entityId: employeeMember.id } })).toBe(1);
  });

  it("an admin cannot deactivate themselves", async () => {
    const res = await setActive(admin.agent, org.id, adminMemberId, false);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("CANNOT_DEACTIVATE_SELF");
  });

  it("an employee cannot deactivate anyone (403)", async () => {
    const res = await setActive(employee.agent, org.id, adminMemberId, false);
    expect(res.status).toBe(403);
    expect((await prisma.organizationMember.findUnique({ where: { id: adminMemberId } })).isActive).toBe(true);
  });

  it("cannot reach a member of another organization by swapping ids", async () => {
    const otherAdminId = otherOrg.membership.memberId;

    // Org A admin, Org A URL, Org B member id -> not found in Org A.
    const viaOwnOrg = await setActive(admin.agent, org.id, otherAdminId, false);
    // Org A admin, Org B URL -> not a member of Org B.
    const viaOtherOrg = await setActive(admin.agent, otherOrg.id, otherAdminId, false);

    expect(viaOwnOrg.status).toBe(404);
    expect(viaOtherOrg.status).toBe(404);
    expect((await prisma.organizationMember.findUnique({ where: { id: otherAdminId } })).isActive).toBe(true);
  });

  it("validates the body and the member id", async () => {
    expect((await setActive(admin.agent, org.id, employeeMember.id, "no")).status).toBe(400);
    expect((await setActive(admin.agent, org.id, "not-a-uuid", false)).status).toBe(400);

    const extraField = await admin.agent
      .patch(`${membersUrl(org.id)}/${employeeMember.id}`)
      .set("Origin", FRONTEND_ORIGIN)
      .send({ isActive: true, role: "ADMIN" });
    expect(extraField.status).toBe(400);
  });

  it("two admins deactivating each other at once: exactly one succeeds, one admin remains", async () => {
    const second = await registerAndLogin(app, { name: "Second Admin" });
    const secondMember = await addMember(org.id, second.user.id, { role: "ADMIN" });

    const results = await Promise.all([
      setActive(admin.agent, org.id, secondMember.id, false),
      setActive(second.agent, org.id, adminMemberId, false),
    ]);

    // Depending on timing the loser gets LAST_ADMIN (inside the locked transaction) or
    // MEMBERSHIP_INACTIVE (it was already deactivated before its request was checked).
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    const loser = results.find((r) => r.status !== 200);
    expect([403, 409]).toContain(loser.status);
    expect(["LAST_ADMIN", "MEMBERSHIP_INACTIVE"]).toContain(loser.body.error.code);

    const activeAdmins = await prisma.organizationMember.count({
      where: { organizationId: org.id, role: "ADMIN", isActive: true },
    });
    expect(activeAdmins).toBe(1);
  });
});
