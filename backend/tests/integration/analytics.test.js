// Analytics: Pro gating, figures per role, organizations kept apart, time zones, caching,
// employee performance and the activity feed.
import { clearTestKeys, closeTestRedis } from "../helpers/testRedis.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { prisma } from "../../src/config/prisma.js";
import { redis } from "../../src/config/redis.js";
import { invalidateSubscription } from "../../src/modules/billing/subscription.service.js";
import { addLeads, addMember, createOrganization, registerAndLogin, send, setSubscription } from "../helpers/factories.js";
import { assertSafeTestDatabase, disconnectDatabase, resetDatabase } from "../helpers/testDb.js";

const app = createApp();
const DAY = 24 * 60 * 60 * 1000;
let admin, employee, outsider, org, otherOrg, member, adminMemberId, outsiderMemberId, customer, otherCustomer;

beforeAll(async () => {
  assertSafeTestDatabase();
  await redis.connect();
});
afterAll(async () => {
  await closeTestRedis();
  redis.disconnect();
  await disconnectDatabase();
});
beforeEach(async () => {
  await resetDatabase();
  await clearTestKeys();
  admin = await registerAndLogin(app, { name: "Asha" });
  employee = await registerAndLogin(app, { name: "Eli" });
  outsider = await registerAndLogin(app, { name: "Omar" });
  org = await createOrganization(admin.agent, "Org A");
  otherOrg = await createOrganization(outsider.agent, "Org B");
  member = await addMember(org.id, employee.user.id);
  adminMemberId = org.membership.memberId;
  outsiderMemberId = otherOrg.membership.memberId;
  customer = await prisma.customer.create({ data: { organizationId: org.id, createdByMemberId: adminMemberId, name: "Acme" } });
  otherCustomer = await prisma.customer.create({ data: { organizationId: otherOrg.id, createdByMemberId: outsiderMemberId, name: "Other" } });
});

const base = (organizationId = org.id) => `/api/v1/organizations/${organizationId}`;
// Like a payment, a changed plan must refresh the cached subscription.
async function plan(organizationId, expiresAt) {
  await setSubscription(organizationId, { plan: "PRO", expiresAt });
  await invalidateSubscription(organizationId);
}
const pro = (organizationId = org.id) => plan(organizationId, new Date(Date.now() + 30 * DAY));
const get = (agent, path, organizationId) => agent.get(`${base(organizationId)}/analytics/${path}`);
async function sales(agent, query = "", organizationId) {
  const res = await get(agent, `sales${query}`, organizationId);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return { cache: res.headers["x-cache"], ...res.body.data.sales };
}
const addDeal = (data) =>
  prisma.deal.create({
    data: { organizationId: org.id, customerId: customer.id, assignedMemberId: adminMemberId, createdByMemberId: adminMemberId, title: "Deal", ...data },
  });
const addOtherDeal = (data) =>
  prisma.deal.create({
    data: { organizationId: otherOrg.id, customerId: otherCustomer.id, assignedMemberId: outsiderMemberId, createdByMemberId: outsiderMemberId, title: "Other", ...data },
  });
const expectError = (res, status, code) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  expect(res.body.error.code).toBe(code);
};

// "YYYY-MM" of a moment in a fixed-offset zone (India has no daylight saving time).
const IST_MS = 5.5 * 60 * 60 * 1000;
const monthKey = (date, offsetMs = 0) => new Date(date.getTime() + offsetMs).toISOString().slice(0, 7);

describe("access", () => {
  it("advanced analytics need Pro; employee figures are admin-only; outsiders get 404", async () => {
    expectError(await get(admin.agent, "sales"), 403, "PRO_REQUIRED");
    expectError(await get(admin.agent, "employees"), 403, "PRO_REQUIRED");
    expect((await get(admin.agent, "dashboard")).status).toBe(200); // basic analytics stay Free

    await pro();
    expect((await get(admin.agent, "sales")).status).toBe(200);
    expect((await get(admin.agent, "employees")).status).toBe(200);
    expect((await get(employee.agent, "sales")).status).toBe(200);
    expectError(await get(employee.agent, "employees"), 403, "FORBIDDEN");

    for (const path of ["dashboard", "sales", "employees"]) {
      expect((await get(outsider.agent, path)).status, path).toBe(404);
    }
  });

  it("rejects time zones that aren't IANA names", async () => {
    await pro();
    for (const timeZone of ["+05:30", "Mars/Olympus", "UTC; DROP TABLE", "x".repeat(65)]) {
      expectError(await get(admin.agent, `sales?timeZone=${encodeURIComponent(timeZone)}`), 400, "VALIDATION_ERROR");
    }
    expect((await sales(admin.agent, "?timeZone=Asia/Calcutta")).timeZone).toBe("Asia/Calcutta");
  });

  it("never grants Pro analytics from a cached copy after the plan ended", async () => {
    const expiresAt = new Date(Date.now() + 10_000); // room for a few ~250 ms round trips
    await plan(org.id, expiresAt);
    expect((await sales(admin.agent)).cache).toBe("MISS");
    expect((await sales(admin.agent)).cache).toBe("HIT");
    await new Promise((resolve) => setTimeout(resolve, expiresAt - Date.now() + 500));
    expectError(await get(admin.agent, "sales"), 403, "PRO_REQUIRED");
  });
});

describe("sales analytics", () => {
  it("adds up each role's own deals and leads, and never another organization's", async () => {
    await pro();
    await pro(otherOrg.id);
    const now = new Date();
    await addDeal({ stage: "WON", amount: "1000.50", closedAt: now });
    await addDeal({ stage: "WON", amount: "200.25", closedAt: now, assignedMemberId: member.id });
    await addDeal({ stage: "LOST", amount: "50.00", closedAt: now, assignedMemberId: member.id });
    await addDeal({ stage: "PROPOSAL", amount: "300.00" });
    await addDeal({ stage: "NEW", amount: "0.10", assignedMemberId: member.id });
    await addDeal({ stage: "WON", amount: "999.99", closedAt: new Date(now.getTime() - 400 * DAY) }); // older than 12 months
    await addOtherDeal({ stage: "WON", amount: "77777.00", closedAt: now });
    await addOtherDeal({ stage: "NEGOTIATION", amount: "88888.00" });

    await addLeads(org.id, adminMemberId, 3, { source: "WEBSITE" });
    await addLeads(org.id, adminMemberId, 1, { source: "WEBSITE", status: "CONVERTED" });
    await addLeads(org.id, adminMemberId, 2, { source: "REFERRAL", status: "CONVERTED", assignedMemberId: member.id });
    await addLeads(org.id, adminMemberId, 2, { source: "REFERRAL", status: "LOST", assignedMemberId: member.id });
    await addLeads(org.id, adminMemberId, 1, { source: "REFERRAL", status: "CONVERTED", archivedAt: now }); // archived: left out
    await addLeads(otherOrg.id, outsiderMemberId, 5, { source: "WEBSITE", status: "CONVERTED" });

    const all = await sales(admin.agent);
    expect(all.wonByMonth).toHaveLength(12);
    expect(all.wonByMonth.at(-1)).toEqual({ month: monthKey(now), won: 2, value: "1200.75" });
    expect(all.wonByMonth.slice(0, -1).every((month) => month.won === 0 && month.value === "0.00")).toBe(true);
    expect(all.leadConversion).toEqual({ total: 8, active: 3, converted: 3, lost: 2, conversionRate: 37.5, closedConversionRate: 60 });
    expect(all.leadSources).toContainEqual({ source: "WEBSITE", total: 4, converted: 1, conversionRate: 25 });
    expect(all.leadSources).toContainEqual({ source: "REFERRAL", total: 4, converted: 2, conversionRate: 50 });
    expect(all.leadSources).toContainEqual({ source: "DIRECT", total: 0, converted: 0, conversionRate: null });
    expect(all.dealsByStage).toContainEqual({ stage: "WON", count: 3, value: "2200.74" });
    expect(all.dealsByStage).toContainEqual({ stage: "PROPOSAL", count: 1, value: "300.00" });
    expect(all.dealsByStage).toContainEqual({ stage: "CONTACTED", count: 0, value: "0.00" });
    expect(all.pipeline).toEqual({ openDeals: 2, value: "300.10" });

    const own = await sales(employee.agent);
    expect(own.wonByMonth.at(-1)).toEqual({ month: monthKey(now), won: 1, value: "200.25" });
    expect(own.leadConversion).toEqual({ total: 4, active: 0, converted: 2, lost: 2, conversionRate: 50, closedConversionRate: 50 });
    expect(own.dealsByStage).toContainEqual({ stage: "WON", count: 1, value: "200.25" });
    expect(own.pipeline).toEqual({ openDeals: 1, value: "0.10" });

    const other = await sales(outsider.agent, "", otherOrg.id);
    expect(other.wonByMonth.at(-1).value).toBe("77777.00");
    expect(other.pipeline).toEqual({ openDeals: 1, value: "88888.00" });
    expect(other.leadConversion.total).toBe(5);
  });

  it("puts a deal in the month of the requested time zone", async () => {
    await pro();
    // 00:30 on the 1st of last month in India = 19:00 on the last day of the month before in UTC.
    const indiaNow = new Date(Date.now() + IST_MS);
    const startOfLastMonth = Date.UTC(indiaNow.getUTCFullYear(), indiaNow.getUTCMonth() - 1, 1) - IST_MS;
    const closedAt = new Date(startOfLastMonth + 30 * 60 * 1000);
    await addDeal({ stage: "WON", amount: "10.00", closedAt });

    const india = await sales(admin.agent, "?timeZone=Asia/Kolkata");
    const utc = await sales(admin.agent, "?timeZone=UTC");
    const wonIn = (result) => result.wonByMonth.filter((month) => month.won > 0).map((month) => month.month);
    expect(wonIn(india)).toEqual([monthKey(closedAt, IST_MS)]);
    expect(wonIn(utc)).toEqual([monthKey(closedAt)]);
    expect(wonIn(india)).not.toEqual(wonIn(utc));
    expect(india.wonByMonth.at(-1).month).toBe(monthKey(new Date(), IST_MS));
  });

  it("is cached per role and time zone, and a deal change refreshes it at once", async () => {
    await pro();
    const deal = await addDeal({ stage: "NEGOTIATION", amount: "500.00", assignedMemberId: member.id });
    expect((await sales(admin.agent)).cache).toBe("MISS");
    expect((await sales(admin.agent)).cache).toBe("HIT");
    expect((await sales(admin.agent, "?timeZone=Asia/Kolkata")).cache).toBe("MISS");
    expect((await sales(employee.agent)).cache).toBe("MISS");

    const moved = await send(employee.agent, "patch", `${base()}/deals/${deal.id}/stage`, { stage: "WON" });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    const after = await sales(admin.agent);
    expect(after.cache).toBe("MISS");
    expect(after.wonByMonth.at(-1)).toMatchObject({ won: 1, value: "500.00" });
    expect(after.pipeline).toEqual({ openDeals: 0, value: "0.00" });
  });
});

describe("employee performance", () => {
  it("lists each active member's results, without other organizations or deactivated members", async () => {
    await pro();
    const gone = await registerAndLogin(app, { name: "Gone" });
    const goneMember = await addMember(org.id, gone.user.id, { isActive: false });
    const now = new Date();
    await addDeal({ stage: "WON", amount: "100.00", closedAt: now, assignedMemberId: member.id });
    await addDeal({ stage: "WON", amount: "150.50", closedAt: now, assignedMemberId: member.id });
    await addDeal({ stage: "LOST", amount: "10.00", closedAt: now, assignedMemberId: member.id });
    await addDeal({ stage: "PROPOSAL", amount: "40.00", assignedMemberId: member.id });
    await addDeal({ stage: "WON", amount: "1.00", closedAt: now, assignedMemberId: goneMember.id });
    await addOtherDeal({ stage: "WON", amount: "999.00", closedAt: now });
    await addLeads(org.id, adminMemberId, 2, { assignedMemberId: member.id, status: "CONTACTED" });
    await addLeads(org.id, adminMemberId, 1, { assignedMemberId: member.id, status: "CONVERTED" });
    await addLeads(org.id, adminMemberId, 1, { assignedMemberId: member.id, status: "LOST" });
    const task = { organizationId: org.id, createdByMemberId: adminMemberId, assignedMemberId: member.id, title: "T" };
    await prisma.task.createMany({
      data: [
        { ...task, dueDate: new Date(now.getTime() - DAY) },
        { ...task, dueDate: new Date(now.getTime() + DAY), status: "IN_PROGRESS" },
        { ...task, dueDate: new Date(now.getTime() - DAY), status: "COMPLETED", completedAt: now },
      ],
    });

    const res = await get(admin.agent, "employees");
    expect(res.status).toBe(200);
    const { employees } = res.body.data.employees;
    expect(employees.map((row) => row.name).sort()).toEqual(["Asha", "Eli"]);
    expect(employees.find((row) => row.name === "Eli")).toEqual({
      memberId: member.id,
      name: "Eli",
      role: "EMPLOYEE",
      leads: { total: 4, active: 2, converted: 1, lost: 1, conversionRate: 25 },
      deals: { open: 1, openValue: "40.00", won: 2, wonValue: "250.50", lost: 1, winRate: 66.7 },
      tasks: { open: 2, overdue: 1, completed: 1 },
    });
    expect(employees.find((row) => row.name === "Asha")).toMatchObject({
      role: "ADMIN",
      deals: { won: 0, wonValue: "0.00", winRate: null },
      leads: { total: 0, conversionRate: null },
    });

    // Reactivating a member refreshes the cached list at once.
    const reactivated = await send(admin.agent, "patch", `${base()}/members/${goneMember.id}`, { isActive: true });
    expect(reactivated.status, JSON.stringify(reactivated.body)).toBe(200);
    const again = await get(admin.agent, "employees");
    expect(again.headers["x-cache"]).toBe("MISS");
    expect(again.body.data.employees.employees.find((row) => row.name === "Gone").deals.wonValue).toBe("1.00");
  });
});

describe("recent activity", () => {
  it("shows employees changes to records they can open, admins everything, nobody another organization's", async () => {
    const created = await send(admin.agent, "post", `${base()}/customers`, { name: "Visible Co", phone: "+91 90000 00001" });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const visibleCustomer = created.body.data.customer;
    await send(admin.agent, "post", `${base()}/customers`, { name: "Hidden Co", phone: "+91 90000 00001" });
    const deal = (
      await send(admin.agent, "post", `${base()}/deals`, { title: "Shared deal", customerId: visibleCustomer.id, assignedMemberId: member.id, amount: "10.00" })
    ).body.data.deal;
    expect((await send(admin.agent, "patch", `${base()}/deals/${deal.id}/stage`, { stage: "PROPOSAL" })).status).toBe(200);
    const doomed = (await send(admin.agent, "post", `${base()}/deals`, { title: "Doomed deal", customerId: visibleCustomer.id, amount: "1.00" })).body.data.deal;
    expect((await send(admin.agent, "delete", `${base()}/deals/${doomed.id}`)).status).toBe(200);
    await send(outsider.agent, "post", `${base(otherOrg.id)}/customers`, { name: "Foreign Co", phone: "+91 90000 00001" });

    const feed = async (agent, organizationId) => (await get(agent, "dashboard", organizationId)).body.data.dashboard.recentActivity;

    const adminFeed = await feed(admin.agent);
    expect(adminFeed.map((item) => item.action)).toEqual([
      "deal.deleted", "deal.created", "deal.stage_changed", "deal.created", "customer.created", "customer.created",
    ]);
    expect(adminFeed[0]).toMatchObject({ entityType: "DEAL", entityName: null, canOpen: false, actorName: "Asha" });
    expect(adminFeed[2]).toMatchObject({ entityName: "Shared deal", canOpen: true, details: { from: "NEW", to: "PROPOSAL" } });
    expect(adminFeed.map((item) => item.entityName)).toContain("Hidden Co");

    const employeeFeed = await feed(employee.agent);
    expect(employeeFeed.map((item) => [item.action, item.entityName])).toEqual([
      ["deal.stage_changed", "Shared deal"],
      ["deal.created", "Shared deal"],
      ["customer.created", "Visible Co"], // visible through the deal assigned to the employee
    ]);

    const outsiderFeed = await feed(outsider.agent, otherOrg.id);
    expect(JSON.stringify(outsiderFeed)).not.toMatch(/Visible|Hidden|Shared/);
  });

  it("names the assignee, and a new change shows up at once", async () => {
    const lead = (await send(admin.agent, "post", `${base()}/leads`, { name: "Kavya", phone: "+91 90000 00001" })).body.data.lead;
    expect((await get(admin.agent, "dashboard")).headers["x-cache"]).toBe("MISS");
    expect((await get(admin.agent, "dashboard")).headers["x-cache"]).toBe("HIT");
    const assigned = await send(admin.agent, "post", `${base()}/leads/${lead.id}/assign`, { memberId: member.id });
    expect(assigned.status, JSON.stringify(assigned.body)).toBe(200);

    const res = await get(admin.agent, "dashboard");
    expect(res.headers["x-cache"]).toBe("MISS");
    expect(res.body.data.dashboard.recentActivity[0]).toMatchObject({
      action: "lead.assigned", entityName: "Kavya", details: { assigneeName: "Eli" },
    });
    const forEmployee = (await get(employee.agent, "dashboard")).body.data.dashboard.recentActivity;
    expect(forEmployee.map((item) => item.action)).toEqual(["lead.assigned", "lead.created"]);
  });
});
