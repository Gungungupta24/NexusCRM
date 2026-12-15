// Customers: CRUD, search/pagination, notes, employee visibility, tenant isolation, plan limit.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { prisma } from "../../src/config/prisma.js";
import { addCustomers, addMember, createOrganization, registerAndLogin, send, setSubscription } from "../helpers/factories.js";
import { assertSafeTestDatabase, disconnectDatabase, resetDatabase } from "../helpers/testDb.js";

const app = createApp();
const DAY = 24 * 60 * 60 * 1000;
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
  employeeMember = await addMember(org.id, employee.user.id);
  adminMemberId = org.membership.memberId;
});

const url = (organizationId, rest = "") => `/api/v1/organizations/${organizationId}/customers${rest}`;
async function createCustomer(agent, organizationId, body = { name: "Acme" }) {
  const res = await send(agent, "post", url(organizationId), body);
  expect(res.status).toBe(201);
  return res.body.data.customer;
}
const names = (res) => res.body.data.customers.map((c) => c.name);

describe("customer CRUD", () => {
  it("creates, reads, updates and archives a customer, with audit entries", async () => {
    const customer = await createCustomer(admin.agent, org.id, {
      name: "  Acme  ",
      email: " Sales@Acme.TEST ",
      phone: "",
      companyName: "Acme Ltd",
    });
    expect(customer).toMatchObject({
      name: "Acme",
      email: "sales@acme.test",
      phone: null, // an empty form field is stored as NULL
      status: "ACTIVE",
      createdBy: { id: adminMemberId, user: { name: "Asha Admin" } },
    });

    const patched = await send(admin.agent, "patch", url(org.id, `/${customer.id}`), { status: "INACTIVE", email: "" });
    expect(patched.status).toBe(200);
    // Only the sent fields change; companyName is untouched.
    expect(patched.body.data.customer).toMatchObject({ status: "INACTIVE", email: null, companyName: "Acme Ltd" });

    const repeated = await send(admin.agent, "patch", url(org.id, `/${customer.id}`), { status: "INACTIVE" });
    expect(repeated.status).toBe(200); // no-op: no extra audit entry

    expect((await send(admin.agent, "delete", url(org.id, `/${customer.id}`))).status).toBe(200);
    expect((await admin.agent.get(url(org.id, `/${customer.id}`))).status).toBe(404);
    expect((await send(admin.agent, "patch", url(org.id, `/${customer.id}`), { name: "X" })).status).toBe(404);
    expect((await send(admin.agent, "delete", url(org.id, `/${customer.id}`))).status).toBe(404);
    expect(names(await admin.agent.get(url(org.id)))).toEqual([]);

    // Archived, not deleted.
    expect((await prisma.customer.findUnique({ where: { id: customer.id } })).archivedAt).not.toBeNull();

    const audit = await prisma.auditLog.findMany({ where: { entityId: customer.id }, orderBy: { createdAt: "asc" } });
    expect(audit.map((a) => a.action)).toEqual(["customer.created", "customer.updated", "customer.archived"]);
    expect(audit[1].metadata).toEqual({ changedFields: ["email", "status"] });
  });

  it("validates input", async () => {
    const bad = [{}, { name: "  " }, { name: "A", email: "nope" }, { name: "A", status: "WEIRD" }, { name: "A", organizationId: otherOrg.id }];
    for (const body of bad) {
      const res = await send(admin.agent, "post", url(org.id), body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    const customer = await createCustomer(admin.agent, org.id);
    expect((await send(admin.agent, "patch", url(org.id, `/${customer.id}`), {})).status).toBe(400);
    expect((await admin.agent.get(url(org.id, "/not-a-uuid"))).status).toBe(400);
    expect((await admin.agent.get(url(org.id, "?page=0"))).status).toBe(400);
    expect((await admin.agent.get(url(org.id, "?pageSize=1000"))).status).toBe(400);
  });
});

describe("search, filter and pagination", () => {
  it("pages through results without overlaps and reports totals", async () => {
    await addCustomers(org.id, adminMemberId, 5); // identical createdAt: the id tie-break matters
    const pages = [];
    for (const page of [1, 2, 3, 4]) pages.push(await admin.agent.get(url(org.id, `?page=${page}&pageSize=2`)));

    expect(pages.map((p) => p.body.data.customers.length)).toEqual([2, 2, 1, 0]);
    expect(pages[0].body.meta).toEqual({ page: 1, pageSize: 2, total: 5, totalPages: 3 });
    expect(new Set(pages.flatMap(names)).size).toBe(5);
  });

  it("searches case-insensitively across fields, treats % and _ literally, and filters by status", async () => {
    await createCustomer(admin.agent, org.id, { name: "Blue Cafe", email: "hi@blue.test" });
    await createCustomer(admin.agent, org.id, { name: "Ravi", companyName: "BLUEPRINT 50% off", status: "INACTIVE" });
    await createCustomer(admin.agent, org.id, { name: "Green_Co", phone: "+91 777" });

    const search = async (q) => names(await admin.agent.get(url(org.id, `?search=${encodeURIComponent(q)}`))).sort();
    expect(await search("blue")).toEqual(["Blue Cafe", "Ravi"]);
    expect(await search("777")).toEqual(["Green_Co"]);
    expect(await search("%")).toEqual(["Ravi"]);
    expect(await search("_")).toEqual(["Green_Co"]);
    expect(names(await admin.agent.get(url(org.id, "?search=blue&status=INACTIVE")))).toEqual(["Ravi"]);
  });
});

describe("employee access", () => {
  it("sees only created, converted-from-own-lead and own-deal customers, also when searching", async () => {
    const base = { organizationId: org.id, createdByMemberId: adminMemberId };
    const hidden = await createCustomer(admin.agent, org.id, { name: "Shared hidden" });
    const viaDeal = await createCustomer(admin.agent, org.id, { name: "Shared deal" });
    const viaLead = await createCustomer(admin.agent, org.id, { name: "Shared lead" });
    await prisma.deal.create({ data: { ...base, customerId: viaDeal.id, assignedMemberId: employeeMember.id, title: "D" } });
    await prisma.lead.create({
      data: { ...base, name: "L", status: "CONVERTED", assignedMemberId: employeeMember.id, convertedCustomerId: viaLead.id },
    });
    const own = await createCustomer(employee.agent, org.id, { name: "Shared own" });

    const expected = ["Shared deal", "Shared lead", "Shared own"];
    expect(names(await employee.agent.get(url(org.id))).sort()).toEqual(expected);
    expect(names(await employee.agent.get(url(org.id, "?search=shared"))).sort()).toEqual(expected);
    expect(names(await admin.agent.get(url(org.id)))).toHaveLength(4);

    expect((await employee.agent.get(url(org.id, `/${hidden.id}`))).status).toBe(404);
    expect((await send(employee.agent, "patch", url(org.id, `/${hidden.id}`), { name: "X" })).status).toBe(404);
    expect((await send(employee.agent, "post", url(org.id, `/${hidden.id}/notes`), { body: "x" })).status).toBe(404);

    expect((await send(employee.agent, "patch", url(org.id, `/${own.id}`), { phone: "1" })).status).toBe(200);
    expect((await send(employee.agent, "delete", url(org.id, `/${own.id}`))).status).toBe(403); // archiving is admin-only
  });
});

describe("notes", () => {
  it("adds notes with their author and lists the newest first", async () => {
    const customer = await createCustomer(employee.agent, org.id);
    const notesUrl = url(org.id, `/${customer.id}/notes`);
    expect((await send(employee.agent, "post", notesUrl, { body: " Called, wants a proposal " })).status).toBe(201);
    expect((await send(admin.agent, "post", notesUrl, { body: "Proposal sent" })).status).toBe(201);
    expect((await send(admin.agent, "post", notesUrl, { body: "   " })).status).toBe(400);

    const res = await employee.agent.get(notesUrl);
    expect(res.body.data.notes.map((n) => [n.author.user.name, n.body])).toEqual([
      ["Asha Admin", "Proposal sent"],
      ["Eli Employee", "Called, wants a proposal"],
    ]);
    expect(res.body.meta.total).toBe(2);
  });
});

describe("tenant isolation", () => {
  it("rejects every operation on another organization's customer, through either URL", async () => {
    const foreign = await createCustomer(outsider.agent, otherOrg.id, { name: "Foreign" });

    for (const organizationId of [org.id, otherOrg.id]) {
      const target = url(organizationId, `/${foreign.id}`);
      expect((await admin.agent.get(target)).status).toBe(404);
      expect((await send(admin.agent, "patch", target, { name: "Hacked" })).status).toBe(404);
      expect((await send(admin.agent, "delete", target)).status).toBe(404);
      expect((await admin.agent.get(`${target}/notes`)).status).toBe(404);
      expect((await send(admin.agent, "post", `${target}/notes`, { body: "x" })).status).toBe(404);
    }
    expect((await send(admin.agent, "post", url(otherOrg.id), { name: "X" })).status).toBe(404);
    expect(names(await admin.agent.get(url(org.id)))).toEqual([]);

    const untouched = await prisma.customer.findUnique({ where: { id: foreign.id } });
    expect(untouched).toMatchObject({ name: "Foreign", archivedAt: null });
    expect(await prisma.customerNote.count()).toBe(0);
  });
});

describe("plan limit", () => {
  it("Free stops at 50 active customers; archiving frees a slot; other organizations are unaffected", async () => {
    await addCustomers(org.id, adminMemberId, 50);
    const refused = await send(admin.agent, "post", url(org.id), { name: "51st" });
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatchObject({
      code: "PLAN_LIMIT_REACHED",
      details: { resource: "activeCustomers", limit: 50, current: 50 },
    });
    await createCustomer(outsider.agent, otherOrg.id);

    const { id } = await prisma.customer.findFirst({ where: { organizationId: org.id } });
    await send(admin.agent, "delete", url(org.id, `/${id}`));
    await createCustomer(admin.agent, org.id, { name: "Fits again" });
  });

  it("two simultaneous requests cannot both take the last slot", async () => {
    await addCustomers(org.id, adminMemberId, 49);
    const results = await Promise.all(["a", "b"].map((name) => send(admin.agent, "post", url(org.id), { name })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 403]);
    expect(await prisma.customer.count({ where: { organizationId: org.id } })).toBe(50);
  });

  it("Pro has no limit, but an expired Pro subscription falls back to Free", async () => {
    await addCustomers(org.id, adminMemberId, 50);
    await setSubscription(org.id, { plan: "PRO", expiresAt: new Date(Date.now() + DAY) });
    await createCustomer(admin.agent, org.id);

    await setSubscription(org.id, { plan: "PRO", expiresAt: new Date(Date.now() - DAY) });
    expect((await send(admin.agent, "post", url(org.id), { name: "X" })).body.error.code).toBe("PLAN_LIMIT_REACHED");
    expect((await admin.agent.get(url(org.id))).body.meta.total).toBe(51); // existing data stays readable
  });
});
