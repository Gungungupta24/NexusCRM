// Multi-tenancy, RBAC and CSRF integration tests.
//
// Scenario: two independent organizations.
//   Org A: adminA (ADMIN), employeeA (EMPLOYEE)
//   Org B: adminB (ADMIN)
// Each test tries to cross the boundary by manually changing IDs in the URL.
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { prisma } from "../../src/config/prisma.js";
import { addMember, createOrganization, FRONTEND_ORIGIN, registerAndLogin } from "../helpers/factories.js";
import { assertSafeTestDatabase, disconnectDatabase, resetDatabase } from "../helpers/testDb.js";

const app = createApp();
let adminA, employeeA, adminB, orgA, orgB;

beforeAll(() => assertSafeTestDatabase());
afterAll(() => disconnectDatabase());

beforeEach(async () => {
  await resetDatabase();
  adminA = await registerAndLogin(app, { name: "Admin A" });
  employeeA = await registerAndLogin(app, { name: "Employee A" });
  adminB = await registerAndLogin(app, { name: "Admin B" });

  orgA = await createOrganization(adminA.agent, "Org A");
  orgB = await createOrganization(adminB.agent, "Org B");
  await addMember(orgA.id, employeeA.user.id, { role: "EMPLOYEE" });
});

describe("POST /organizations", () => {
  it("creates organization + ADMIN membership + FREE subscription + audit log together", async () => {
    const organization = await prisma.organization.findUnique({
      where: { id: orgA.id },
      include: { members: true, subscription: true, auditLogs: true },
    });

    expect(organization.slug).toBe("org-a");
    expect(organization.members).toHaveLength(2); // admin + the employee added in beforeEach
    expect(organization.members.find((m) => m.userId === adminA.user.id)).toMatchObject({ role: "ADMIN", isActive: true });
    expect(organization.subscription).toMatchObject({ plan: "FREE", status: "ACTIVE", expiresAt: null });
    expect(organization.auditLogs.map((log) => log.action)).toContain("organization.created");
  });

  it("gives a unique slug when two organizations share a name", async () => {
    const second = await createOrganization(adminB.agent, "Org A");
    expect(second.slug).not.toBe("org-a");
    expect(second.slug).toMatch(/^org-a-[0-9a-f]{6}$/);
  });

  it("requires authentication", async () => {
    const res = await request(app).post("/api/v1/organizations").set("Origin", FRONTEND_ORIGIN).send({ name: "X" });
    expect(res.status).toBe(401);
  });
});

describe("tenant isolation (cross-tenant access by changing IDs)", () => {
  it("lists only the organizations the user belongs to", async () => {
    const res = await adminA.agent.get("/api/v1/organizations");
    expect(res.body.data.organizations.map((o) => o.id)).toEqual([orgA.id]);
  });

  it("admin of Org A cannot read Org B (404, existence not revealed)", async () => {
    const res = await adminA.agent.get(`/api/v1/organizations/${orgB.id}`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });

  it("admin of Org A cannot modify Org B, and Org B is unchanged in the database", async () => {
    const res = await adminA.agent
      .patch(`/api/v1/organizations/${orgB.id}`)
      .set("Origin", FRONTEND_ORIGIN)
      .send({ name: "Hacked" });

    expect(res.status).toBe(404);
    expect((await prisma.organization.findUnique({ where: { id: orgB.id } })).name).toBe("Org B");
  });

  it("an unknown or malformed organization id returns 404", async () => {
    const unknown = await adminA.agent.get("/api/v1/organizations/0193f0b0-0000-7000-8000-000000000000");
    const malformed = await adminA.agent.get("/api/v1/organizations/not-a-uuid");
    expect(unknown.status).toBe(404);
    expect(malformed.status).toBe(404);
  });

  it("the DATABASE rejects a record that references another tenant's data (composite FK)", async () => {
    const employeeMembership = await prisma.organizationMember.findFirst({ where: { organizationId: orgA.id } });
    const customerB = await prisma.customer.create({
      data: {
        organizationId: orgB.id,
        name: "Org B customer",
        createdByMemberId: (await prisma.organizationMember.findFirst({ where: { organizationId: orgB.id } })).id,
      },
    });

    // A deal in Org A pointing at Org B's customer must be impossible, even with direct DB access.
    await expect(
      prisma.deal.create({
        data: {
          organizationId: orgA.id,
          customerId: customerB.id,
          assignedMemberId: employeeMembership.id,
          createdByMemberId: employeeMembership.id,
          title: "Cross-tenant deal",
        },
      }),
    ).rejects.toMatchObject({ code: "P2003" });
  });
});

describe("role-based access control", () => {
  it("an employee can read their organization", async () => {
    const res = await employeeA.agent.get(`/api/v1/organizations/${orgA.id}`);
    expect(res.status).toBe(200);
    expect(res.body.data.membership.role).toBe("EMPLOYEE");
  });

  it("an employee cannot update organization settings (403)", async () => {
    const res = await employeeA.agent
      .patch(`/api/v1/organizations/${orgA.id}`)
      .set("Origin", FRONTEND_ORIGIN)
      .send({ name: "Renamed by employee" });

    expect(res.status).toBe(403);
    expect((await prisma.organization.findUnique({ where: { id: orgA.id } })).name).toBe("Org A");
  });

  it("an admin can update organization settings", async () => {
    const res = await adminA.agent
      .patch(`/api/v1/organizations/${orgA.id}`)
      .set("Origin", FRONTEND_ORIGIN)
      .send({ name: "Org A Renamed", description: "Updated" });

    expect(res.status).toBe(200);
    expect(res.body.data.organization).toMatchObject({ name: "Org A Renamed", description: "Updated" });
  });

  it("rejects fields that may not be changed here (e.g. slug)", async () => {
    const res = await adminA.agent
      .patch(`/api/v1/organizations/${orgA.id}`)
      .set("Origin", FRONTEND_ORIGIN)
      .send({ slug: "taken-over" });
    expect(res.status).toBe(400);
  });

  it("role changes take effect on the next request (role is read from the DB, not the token)", async () => {
    await prisma.organizationMember.updateMany({
      where: { organizationId: orgA.id, userId: adminA.user.id },
      data: { role: "EMPLOYEE" },
    });

    const res = await adminA.agent
      .patch(`/api/v1/organizations/${orgA.id}`)
      .set("Origin", FRONTEND_ORIGIN)
      .send({ name: "Still admin?" });
    expect(res.status).toBe(403);
  });

  it("a deactivated member is rejected immediately and the organization disappears from their list", async () => {
    await prisma.organizationMember.updateMany({
      where: { organizationId: orgA.id, userId: employeeA.user.id },
      data: { isActive: false },
    });

    const res = await employeeA.agent.get(`/api/v1/organizations/${orgA.id}`);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("MEMBERSHIP_INACTIVE");

    const list = await employeeA.agent.get("/api/v1/organizations");
    expect(list.body.data.organizations).toHaveLength(0);
  });
});

describe("CSRF origin check", () => {
  it("rejects state-changing requests from a foreign origin", async () => {
    const res = await adminA.agent
      .patch(`/api/v1/organizations/${orgA.id}`)
      .set("Origin", "https://evil.test")
      .send({ name: "CSRF" });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("INVALID_ORIGIN");
    expect((await prisma.organization.findUnique({ where: { id: orgA.id } })).name).toBe("Org A");
  });
});
