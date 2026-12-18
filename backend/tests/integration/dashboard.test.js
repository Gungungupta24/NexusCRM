// Dashboard figures and the Redis cache in front of them.
import { clearTestKeys, closeTestRedis, rawRedis, testKeys, withoutRedis } from "../helpers/testRedis.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { prisma } from "../../src/config/prisma.js";
import { redis } from "../../src/config/redis.js";
import { getOrLoad, invalidateScope } from "../../src/utils/cache.js";
import { addCustomers, addLeads, addMember, createOrganization, registerAndLogin, send } from "../helpers/factories.js";
import { assertSafeTestDatabase, disconnectDatabase, resetDatabase } from "../helpers/testDb.js";

const app = createApp();
let admin, employee, outsider, org, otherOrg, member, adminMemberId;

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
});

const base = (organizationId = org.id) => `/api/v1/organizations/${organizationId}`;
async function dashboard(agent, organizationId) {
  const res = await agent.get(`${base(organizationId)}/analytics/dashboard`);
  expect(res.status).toBe(200);
  return { cache: res.headers["x-cache"], ...res.body.data.dashboard };
}

describe("dashboard", () => {
  it("shows each role its own figures and never another organization's", async () => {
    await addLeads(org.id, adminMemberId, 2, { assignedMemberId: member.id });
    await addLeads(org.id, adminMemberId, 3);
    await addLeads(org.id, adminMemberId, 1, { status: "LOST" });
    await addLeads(org.id, adminMemberId, 4, { archivedAt: new Date() });
    await addCustomers(org.id, adminMemberId, 2);
    await addCustomers(org.id, member.id, 1);

    expect(await dashboard(admin.agent)).toMatchObject({
      customers: { total: 3 },
      leads: { total: 6, active: 5, converted: 0, unassigned: 3, byStatus: { NEW: 5, LOST: 1, CONTACTED: 0 } },
    });
    const own = await dashboard(employee.agent);
    expect(own).toMatchObject({ cache: "MISS", customers: { total: 1 }, leads: { total: 2, active: 2 } });
    expect(own.leads).not.toHaveProperty("unassigned");
    expect(await dashboard(outsider.agent, otherOrg.id)).toMatchObject({ customers: { total: 0 }, leads: { total: 0 } });
    expect((await outsider.agent.get(`${base()}/analytics/dashboard`)).status).toBe(404);
  });

  it("serves the second request from Redis, and reloads after every relevant change", async () => {
    expect((await dashboard(admin.agent)).cache).toBe("MISS");
    expect((await dashboard(admin.agent)).cache).toBe("HIT");
    expect((await dashboard(employee.agent)).cache).toBe("MISS"); // separate copy
    expect((await testKeys()).some((key) => key.endsWith(`tenant:${org.id}:dashboard:admin`))).toBe(true);

    let leadId, customerId;
    const post = (path, body) => send(admin.agent, "post", `${base()}${path}`, body);
    const changes = [
      ["create lead", async () => { const res = await post("/leads", { name: "L", phone: "+91 90000 00001" }); leadId = res.body.data.lead.id; return res; }, { total: 1, active: 1, unassigned: 1 }, 0],
      ["assign", () => post(`/leads/${leadId}/assign`, { memberId: member.id }), { total: 1, unassigned: 0 }, 0],
      ["status", () => send(admin.agent, "patch", `${base()}/leads/${leadId}`, { status: "QUALIFIED" }), { byStatus: { QUALIFIED: 1 } }, 0],
      ["convert", async () => { const res = await post(`/leads/${leadId}/convert`); customerId = res.body.data.customer.id; return res; }, { active: 0, converted: 1 }, 1],
      ["archive lead", () => send(admin.agent, "delete", `${base()}/leads/${leadId}`), { total: 0 }, 1],
      ["create customer", () => post("/customers", { name: "C", phone: "+91 90000 00001" }), { total: 0 }, 2],
      ["archive customer", () => send(admin.agent, "delete", `${base()}/customers/${customerId}`), { total: 0 }, 1],
    ];
    for (const [name, change, leads, customers] of changes) {
      expect((await change()).status, name).toBeLessThan(300);
      expect(await dashboard(admin.agent), name).toMatchObject({ cache: "MISS", leads, customers: { total: customers } });
    }
    expect((await dashboard(admin.agent)).cache).toBe("HIT");
  }, 120_000); // about 20 API calls against a remote database

  it("keeps other organizations' caches when one organization changes", async () => {
    await dashboard(outsider.agent, otherOrg.id);
    await send(admin.agent, "post", `${base()}/leads`, { name: "L", phone: "+91 90000 00001" });
    expect((await dashboard(outsider.agent, otherOrg.id)).cache).toBe("HIT");
  });
});

describe("deal figures", () => {
  it("follow every deal change, per role", async () => {
    const customer = await prisma.customer.create({ data: { organizationId: org.id, createdByMemberId: adminMemberId, name: "C" } });
    expect((await dashboard(admin.agent)).deals).toEqual({ total: 0, open: 0, won: 0, lost: 0, wonValue: "0.00" });
    const created = await send(admin.agent, "post", `${base()}/deals`, { title: "D", customerId: customer.id, amount: "100.10" });
    const dealUrl = `${base()}/deals/${created.body.data.deal.id}`;

    const steps = [
      ["create", async () => created, { total: 1, open: 1, won: 0, wonValue: "0.00" }, 0],
      ["win", () => send(admin.agent, "patch", `${dealUrl}/stage`, { stage: "WON" }), { total: 1, open: 0, won: 1, wonValue: "100.10" }, 0],
      ["edit and assign", () => send(admin.agent, "patch", dealUrl, { amount: "200", assignedMemberId: member.id }), { won: 1, wonValue: "200.00" }, 1],
      ["lose", () => send(admin.agent, "patch", `${dealUrl}/stage`, { stage: "LOST" }), { won: 0, lost: 1, wonValue: "0.00" }, 1],
      ["delete", () => send(admin.agent, "delete", dealUrl), { total: 0, lost: 0 }, 0],
    ];
    for (const [name, change, deals, employeeTotal] of steps) {
      expect((await change()).status, name).toBeLessThan(300);
      expect(await dashboard(admin.agent), name).toMatchObject({ cache: "MISS", deals });
      // The assigned deal also gives the employee access to its customer.
      expect(await dashboard(employee.agent), name).toMatchObject({ deals: { total: employeeTotal }, customers: { total: employeeTotal } });
    }
  }, 120_000);
});

describe("cache helper", () => {
  const read = (load) => getOrLoad({ organizationId: org.id, scope: "demo", variant: "x", ttlSeconds: 30, load });

  it("never serves data that was loaded before an invalidation but stored after it", async () => {
    const slow = await read(async () => {
      await invalidateScope(org.id, "demo"); // a writer commits while we are loading
      return "old";
    });
    expect(slow).toEqual({ value: "old", status: "MISS" });
    expect(await read(async () => "new")).toEqual({ value: "new", status: "MISS" });
    expect(await read(async () => "unused")).toEqual({ value: "new", status: "HIT" });
  });

  it("sets an expiry on everything it stores", async () => {
    await invalidateScope(org.id, "demo");
    await read(async () => 1);
    const keys = await testKeys();
    expect(keys).toHaveLength(2);
    for (const key of keys) expect(await rawRedis().ttl(key)).toBeGreaterThan(0);
  });

  it("falls back to PostgreSQL when Redis is down", async () => {
    await addCustomers(org.id, adminMemberId, 1);
    await withoutRedis(redis, async () => {
      expect(await dashboard(admin.agent)).toMatchObject({ cache: "BYPASS", customers: { total: 1 } });
      expect((await send(admin.agent, "post", `${base()}/customers`, { name: "C", phone: "+91 90000 00001" })).status).toBe(201);
      expect(await prisma.customer.count()).toBe(2);
    });
  });
});
