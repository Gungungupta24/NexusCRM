// Leads: CRUD, filters, employee rules, assignment, conversion, tenant isolation, plan limit.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { prisma } from "../../src/config/prisma.js";
import { addCustomers, addLeads, addMember, createOrganization, registerAndLogin, send } from "../helpers/factories.js";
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
  employeeMember = await addMember(org.id, employee.user.id);
  adminMemberId = org.membership.memberId;
});

const url = (organizationId, rest = "") => `/api/v1/organizations/${organizationId}/leads${rest}`;
async function createLead(agent, organizationId, body = {}) {
  const res = await send(agent, "post", url(organizationId), { name: "Lead", phone: "+91 90000 00001", ...body });
  expect(res.status).toBe(201);
  return res.body.data.lead;
}
const patch = (agent, id, body, organizationId = org.id) => send(agent, "patch", url(organizationId, `/${id}`), body);
const assign = (agent, id, memberId, organizationId = org.id) => send(agent, "post", url(organizationId, `/${id}/assign`), { memberId });
const convert = (agent, id, organizationId = org.id) => send(agent, "post", url(organizationId, `/${id}/convert`));
const names = (res) => res.body.data.leads.map((l) => l.name).sort();

describe("lead CRUD", () => {
  it("creates with defaults, updates, archives, and audits the status change", async () => {
    const lead = await createLead(admin.agent, org.id, { name: "Kavya", email: "K@X.test", priority: "HIGH", source: "WEBSITE" });
    expect(lead).toMatchObject({ status: "NEW", priority: "HIGH", source: "WEBSITE", email: "k@x.test", assignedMember: null });

    const updated = await patch(admin.agent, lead.id, { status: "CONTACTED", phone: "+91 98765 43210" });
    expect(updated.body.data.lead).toMatchObject({ status: "CONTACTED", phone: "+91 98765 43210", priority: "HIGH", source: "WEBSITE" });

    expect((await send(admin.agent, "delete", url(org.id, `/${lead.id}`))).status).toBe(200);
    expect((await admin.agent.get(url(org.id, `/${lead.id}`))).status).toBe(404);
    expect((await patch(admin.agent, lead.id, { name: "X" })).status).toBe(404);

    const audit = await prisma.auditLog.findMany({ where: { entityId: lead.id }, orderBy: { createdAt: "asc" } });
    expect(audit.map((a) => a.action)).toEqual(["lead.created", "lead.status_changed", "lead.archived"]);
    expect(audit[1].metadata).toMatchObject({ from: "NEW", to: "CONTACTED" });
  });

  it("validates input and never lets PATCH set CONVERTED or the assignee", async () => {
    expect((await send(admin.agent, "post", url(org.id), { name: "" })).status).toBe(400);
    expect((await send(admin.agent, "post", url(org.id), { name: "A", phone: "+91 90000 00001", priority: "URGENT" })).status).toBe(400);
    const lead = await createLead(admin.agent, org.id);
    expect((await patch(admin.agent, lead.id, {})).status).toBe(400);
    expect((await patch(admin.agent, lead.id, { status: "CONVERTED" })).status).toBe(400);
    expect((await patch(admin.agent, lead.id, { assignedMemberId: employeeMember.id })).status).toBe(400);
    expect((await send(admin.agent, "post", url(org.id, `/${lead.id}/assign`), {})).status).toBe(400);
  });

  it("filters by status, priority, source, assignee and search", async () => {
    await createLead(admin.agent, org.id, { name: "A", priority: "HIGH", source: "WEBSITE", assignedMemberId: employeeMember.id });
    await createLead(admin.agent, org.id, { name: "B", priority: "LOW", source: "REFERRAL", companyName: "Pixel" });
    await addLeads(org.id, adminMemberId, 1, { name: "C", status: "LOST", priority: "HIGH" });

    const list = async (query) => names(await admin.agent.get(url(org.id, `?${query}`)));
    expect(await list("status=LOST")).toEqual(["C"]);
    expect(await list("priority=HIGH")).toEqual(["A", "C"]);
    expect(await list("priority=HIGH&source=WEBSITE")).toEqual(["A"]);
    expect(await list(`assignedMemberId=${employeeMember.id}`)).toEqual(["A"]);
    expect(await list("assignedMemberId=unassigned")).toEqual(["B", "C"]);
    expect(await list("search=pixel")).toEqual(["B"]);
    expect((await admin.agent.get(url(org.id, "?assignedMemberId=abc"))).status).toBe(400);
  });
});

describe("employee access", () => {
  it("sees only assigned leads and may change only their status", async () => {
    const mine = await createLead(admin.agent, org.id, { name: "Mine", assignedMemberId: employeeMember.id });
    const other = await createLead(admin.agent, org.id, { name: "Other" });

    expect(names(await employee.agent.get(url(org.id)))).toEqual(["Mine"]);
    // Asking for the unassigned ones must not widen the view.
    expect(names(await employee.agent.get(url(org.id, "?assignedMemberId=unassigned")))).toEqual([]);
    expect((await employee.agent.get(url(org.id, `/${other.id}`))).status).toBe(404);
    expect((await patch(employee.agent, other.id, { status: "LOST" })).status).toBe(404);
    expect((await convert(employee.agent, other.id)).status).toBe(404);

    expect((await patch(employee.agent, mine.id, { status: "QUALIFIED" })).status).toBe(200);
    expect((await patch(employee.agent, mine.id, { status: "LOST", name: "Renamed" })).status).toBe(403);
    expect((await send(employee.agent, "post", url(org.id), { name: "X" })).status).toBe(403);
    expect((await assign(employee.agent, mine.id, adminMemberId)).status).toBe(403);
    expect((await send(employee.agent, "delete", url(org.id, `/${mine.id}`))).status).toBe(403);
    expect(await prisma.lead.findUnique({ where: { id: mine.id } })).toMatchObject({ name: "Mine", status: "QUALIFIED", archivedAt: null });
  });
});

describe("assignment", () => {
  it("assigns, reassigns and unassigns; the previous assignee loses access at once", async () => {
    const lead = await createLead(admin.agent, org.id);
    const assigned = await assign(admin.agent, lead.id, employeeMember.id);
    expect(assigned.status).toBe(200);
    expect(assigned.body.data.lead).toMatchObject({ allocationStatus: "ASSIGNED", assignedMember: { id: employeeMember.id, user: { name: "Eli Employee" } } });
    expect((await employee.agent.get(url(org.id, `/${lead.id}`))).status).toBe(200);

    await assign(admin.agent, lead.id, employeeMember.id); // no-op
    await assign(admin.agent, lead.id, adminMemberId);
    expect((await employee.agent.get(url(org.id, `/${lead.id}`))).status).toBe(404);

    const cleared = await assign(admin.agent, lead.id, null);
    expect(cleared.body.data.lead).toMatchObject({ allocationStatus: "NOT_REQUESTED", assignedMember: null });

    const audit = await prisma.auditLog.findMany({ where: { entityId: lead.id }, orderBy: { createdAt: "asc" } });
    expect(audit.map((a) => a.action)).toEqual(["lead.created", "lead.assigned", "lead.assigned", "lead.unassigned"]);
  }, 60_000);

  it("refuses deactivated members and members of other organizations, on assign and on create", async () => {
    const lead = await createLead(admin.agent, org.id);
    await prisma.organizationMember.update({ where: { id: employeeMember.id }, data: { isActive: false } });

    for (const memberId of [employeeMember.id, otherOrg.membership.memberId]) {
      const res = await assign(admin.agent, lead.id, memberId);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("INVALID_ASSIGNEE");
      expect((await send(admin.agent, "post", url(org.id), { name: "X", phone: "+91 90000 00001", assignedMemberId: memberId })).status).toBe(400);
    }
    expect(await prisma.lead.count()).toBe(1);
  });
});

describe("conversion", () => {
  it("creates the customer from the lead, links both, and makes the lead read-only", async () => {
    const lead = await createLead(admin.agent, org.id, {
      name: "Kavya", email: "k@x.test", phone: "+91 90000 00003", companyName: "Pixel", description: "Wants a site", assignedMemberId: employeeMember.id,
    });
    const res = await convert(employee.agent, lead.id);
    expect(res.status).toBe(201);
    const { customer } = res.body.data;
    expect(customer).toMatchObject({ name: "Kavya", email: "k@x.test", phone: "+91 90000 00003", companyName: "Pixel", notes: "Wants a site", status: "ACTIVE" });
    expect(res.body.data.lead).toMatchObject({ status: "CONVERTED", convertedCustomer: { id: customer.id } });
    expect(res.body.data.lead.convertedAt).not.toBeNull();

    for (const again of [
      await convert(admin.agent, lead.id),
      await patch(admin.agent, lead.id, { status: "NEW" }),
      await assign(admin.agent, lead.id, null),
    ]) {
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe("LEAD_ALREADY_CONVERTED");
    }
    expect(await prisma.customer.count()).toBe(1);
  });

  it("simultaneous conversions create exactly one customer", async () => {
    const lead = await createLead(admin.agent, org.id, { assignedMemberId: employeeMember.id });
    const results = await Promise.all([admin.agent, employee.agent, admin.agent].map((agent) => convert(agent, lead.id)));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await prisma.customer.count()).toBe(1);
  });

  it("rolls back completely when the customer limit is reached, and refuses LOST leads", async () => {
    const lead = await createLead(admin.agent, org.id);
    await addCustomers(org.id, adminMemberId, 50);
    const refused = await convert(admin.agent, lead.id);
    expect(refused.status).toBe(403);
    expect(refused.body.error.details.resource).toBe("activeCustomers");
    expect(await prisma.lead.findUnique({ where: { id: lead.id } })).toMatchObject({ status: "NEW", convertedCustomerId: null });
    expect(await prisma.customer.count()).toBe(50);

    await patch(admin.agent, lead.id, { status: "LOST" });
    expect((await convert(admin.agent, lead.id)).body.error.code).toBe("LEAD_LOST");
  });
});

describe("tenant isolation", () => {
  it("rejects every operation on another organization's lead, through either URL", async () => {
    const foreign = await createLead(outsider.agent, otherOrg.id, { name: "Foreign" });

    for (const organizationId of [org.id, otherOrg.id]) {
      expect((await admin.agent.get(url(organizationId, `/${foreign.id}`))).status).toBe(404);
      expect((await patch(admin.agent, foreign.id, { name: "Hacked" }, organizationId)).status).toBe(404);
      expect((await assign(admin.agent, foreign.id, adminMemberId, organizationId)).status).toBe(404);
      expect((await convert(admin.agent, foreign.id, organizationId)).status).toBe(404);
      expect((await send(admin.agent, "delete", url(organizationId, `/${foreign.id}`))).status).toBe(404);
    }
    expect(names(await admin.agent.get(url(org.id)))).toEqual([]);
    expect(await prisma.lead.findUnique({ where: { id: foreign.id } })).toMatchObject({
      name: "Foreign", status: "NEW", assignedMemberId: null, archivedAt: null,
    });
    expect(await prisma.customer.count()).toBe(0);
  });
});

describe("plan limit", () => {
  it("Free stops at 100 active leads; a LOST lead frees a slot but cannot be reopened past the limit", async () => {
    await addLeads(org.id, adminMemberId, 99);
    const results = await Promise.all(["a", "b"].map((name) => send(admin.agent, "post", url(org.id), { name, phone: "+91 90000 00001" })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 403]); // only one gets the last slot
    expect(results.find((r) => r.status === 403).body.error.code).toBe("PLAN_LIMIT_REACHED");

    const { id } = results.find((r) => r.status === 201).body.data.lead;
    expect((await patch(admin.agent, id, { status: "LOST" })).status).toBe(200);
    await createLead(admin.agent, org.id, { name: "Takes the free slot" });

    const reopen = await patch(admin.agent, id, { status: "NEW" });
    expect(reopen.status).toBe(403);
    expect(reopen.body.error.code).toBe("PLAN_LIMIT_REACHED");
    // Moving an already active lead needs no new slot.
    const active = await prisma.lead.findFirst({ where: { organizationId: org.id, status: "NEW" } });
    expect((await patch(admin.agent, active.id, { status: "CONTACTED" })).status).toBe(200);
  });
});

describe("contact details", () => {
  const post = (body) => send(admin.agent, "post", url(org.id), { name: "Contact Lead", ...body });

  it("needs an email or a phone; a valid phone is required if one is given", async () => {
    const none = await post({});
    expect(none.status).toBe(400);
    expect(none.body.error.details.map((issue) => issue.path)).toEqual(["email", "phone"]);
    expect((await post({ phone: "abc" })).status).toBe(400);
    expect((await post({ phone: "+91 98765 43210" })).status).toBe(201);
  });

  it("an employee can still change the status of an old lead without contact details", async () => {
    const old = await prisma.lead.create({
      data: { organizationId: org.id, createdByMemberId: adminMemberId, name: "Legacy", assignedMemberId: employeeMember.id },
      select: { id: true },
    });
    expect((await patch(employee.agent, old.id, { status: "CONTACTED" })).status).toBe(200);
    const lead = await createLead(admin.agent, org.id, { phone: "+91 98765 43210" });
    expect((await patch(admin.agent, lead.id, { phone: "" })).status).toBe(400);
  });

  it("refuses a second open lead with the same email, but not after conversion", async () => {
    const first = await createLead(admin.agent, org.id, { email: "kavya@example.test" });
    const again = await post({ email: "Kavya@Example.test" });
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: "DUPLICATE_EMAIL", details: [{ path: "email" }] });

    const other = await createLead(admin.agent, org.id, { name: "Other" });
    expect((await patch(admin.agent, other.id, { email: "kavya@example.test" })).body.error.code).toBe("DUPLICATE_EMAIL");

    // Converted: that person is a customer now, so a new lead for them is allowed...
    expect((await convert(admin.agent, first.id)).status).toBe(201);
    const second = await createLead(admin.agent, org.id, { name: "Kavya again", email: "kavya@example.test" });
    // ...but converting it would create a second customer with the same email.
    const converted = await convert(admin.agent, second.id);
    expect(converted.status).toBe(409);
    expect(converted.body.error.code).toBe("DUPLICATE_EMAIL");
    expect(await prisma.customer.count({ where: { email: "kavya@example.test" } })).toBe(1);
  });
});
