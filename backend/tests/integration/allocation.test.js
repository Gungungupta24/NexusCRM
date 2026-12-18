// Automatic lead allocation: API -> Redis queue -> worker -> PostgreSQL.
import { clearTestKeys, closeTestRedis } from "../helpers/testRedis.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/app.js";
import { prisma } from "../../src/config/prisma.js";
import { redis } from "../../src/config/redis.js";
import { allocateLead, reconcilePendingAllocations } from "../../src/modules/leads/allocation.service.js";
import { closeLeadAllocationQueue, enqueueLeadAllocation, getLeadAllocationQueue } from "../../src/queues/leadAllocation.queue.js";
import { createLeadAllocationWorker } from "../../src/workers/leadAllocation.worker.js";
import { addLeads, addMember, createOrganization, registerAndLogin, send, setSubscription } from "../helpers/factories.js";
import { assertSafeTestDatabase, disconnectDatabase, resetDatabase } from "../helpers/testDb.js";

const app = createApp();
const DAY = 24 * 60 * 60 * 1000;
let admin, org, adminMemberId, ravi, sara, otherOrg, otherEmployee, worker;

beforeAll(async () => {
  assertSafeTestDatabase();
  await redis.connect();
});
afterAll(async () => {
  await closeLeadAllocationQueue();
  await closeTestRedis();
  redis.disconnect();
  await disconnectDatabase();
});

beforeEach(async () => {
  await resetDatabase();
  admin = await registerAndLogin(app, { name: "Asha Admin" });
  const [u1, u2, outsider, u3] = [
    await registerAndLogin(app, { name: "Ravi" }),
    await registerAndLogin(app, { name: "Sara" }),
    await registerAndLogin(app, { name: "Omar" }),
    await registerAndLogin(app, { name: "Other Employee" }),
  ];
  org = await createOrganization(admin.agent, "Org A");
  otherOrg = await createOrganization(outsider.agent, "Org B");
  adminMemberId = org.membership.memberId;
  ravi = await addMember(org.id, u1.user.id);
  sara = await addMember(org.id, u2.user.id);
  otherEmployee = await addMember(otherOrg.id, u3.user.id); // zero leads: would win if tenants leaked
  await setSubscription(org.id, { plan: "PRO", expiresAt: new Date(Date.now() + DAY) });
  await prisma.organization.update({ where: { id: org.id }, data: { autoAllocationEnabled: true } });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await worker?.close();
  worker = null;
  await closeLeadAllocationQueue();
  await clearTestKeys();
});

const url = (rest = "") => `/api/v1/organizations/${org.id}${rest}`;
async function createLead(body = {}) {
  const res = await send(admin.agent, "post", url("/leads"), { name: "Lead", phone: "+91 90000 00001", ...body });
  expect(res.status).toBe(201);
  return res.body.data.lead;
}
const addPending = (count = 1, requestedAt = new Date()) =>
  addLeads(org.id, adminMemberId, count, { allocationStatus: "PENDING", allocationRequestedAt: requestedAt });
const getLead = (id) => prisma.lead.findUnique({ where: { id } });
const settled = (id) =>
  vi.waitFor(async () => {
    const lead = await getLead(id);
    expect(lead.allocationStatus).not.toBe("PENDING");
    return lead;
  }, { timeout: 25_000, interval: 300 });

describe("through the queue", () => {
  it("assigns a new lead to the least-loaded employee of the same organization, and notifies them", async () => {
    await addLeads(org.id, adminMemberId, 2, { assignedMemberId: ravi.id });
    await addLeads(org.id, adminMemberId, 1, { assignedMemberId: sara.id });
    // Closed leads are no workload: without this rule Ravi would win.
    await addLeads(org.id, adminMemberId, 5, { assignedMemberId: sara.id, status: "LOST" });
    worker = createLeadAllocationWorker();

    const lead = await createLead({ name: "Kavya" });
    expect(lead).toMatchObject({ allocationStatus: "PENDING", assignedMember: null });

    expect(await settled(lead.id)).toMatchObject({ allocationStatus: "ASSIGNED", assignedMemberId: sara.id });
    const notifications = await prisma.notification.findMany();
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({ organizationId: org.id, memberId: sara.id, type: "LEAD_ASSIGNED", relatedEntityId: lead.id });
    const audit = await prisma.auditLog.findFirst({ where: { action: "lead.auto_assigned" } });
    expect(audit).toMatchObject({ entityId: lead.id, userId: null, metadata: { to: sara.id, previousActiveLeads: 1 } });
  });

  it("does not queue twice for the same request", async () => {
    await addPending();
    const { id: leadId, allocationRequestedAt: requestedAt } = await prisma.lead.findFirst();
    for (let i = 0; i < 3; i += 1) expect(await enqueueLeadAllocation({ organizationId: org.id, leadId, requestedAt })).toBe(true);
    expect(await getLeadAllocationQueue().getWaitingCount()).toBe(1);
  });

  it("retries after an error, and marks the lead FAILED when every attempt fails", async () => {
    await addPending(2);
    const [first, second] = await prisma.lead.findMany({ orderBy: { id: "asc" } });
    const queue = getLeadAllocationQueue();
    const data = (lead) => ({ organizationId: org.id, leadId: lead.id });
    const transaction = prisma.$transaction.bind(prisma);
    const spy = vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(new Error("simulated database error")).mockImplementation(transaction);
    worker = createLeadAllocationWorker();

    await queue.add("allocate", data(first), { attempts: 2, backoff: { type: "fixed", delay: 100 } });
    expect((await settled(first.id)).allocationStatus).toBe("ASSIGNED");

    spy.mockRejectedValue(new Error("simulated database error"));
    await queue.add("allocate", data(second), { attempts: 2, backoff: { type: "fixed", delay: 100 } });
    expect(await settled(second.id)).toMatchObject({ allocationStatus: "FAILED", assignedMemberId: null });
    expect(await queue.getFailedCount()).toBe(1);
    spy.mockRestore();

    // The admin can try again.
    const retry = await send(admin.agent, "post", url(`/leads/${second.id}/allocate`));
    expect(retry.status).toBe(202);
    expect((await settled(second.id)).allocationStatus).toBe("ASSIGNED");
  });

  it("rejects jobs with invalid data or a lead of another organization, without retrying", async () => {
    await addPending();
    const lead = await prisma.lead.findFirst();
    const queue = getLeadAllocationQueue();
    worker = createLeadAllocationWorker();
    await queue.add("allocate", { organizationId: org.id });
    await queue.add("allocate", { organizationId: otherOrg.id, leadId: lead.id });
    await vi.waitFor(async () => expect(await queue.getFailedCount()).toBe(2), { timeout: 20_000, interval: 300 });
    expect((await queue.getFailed()).map((job) => job.attemptsMade)).toEqual([1, 1]);
    expect(await getLead(lead.id)).toMatchObject({ allocationStatus: "PENDING", assignedMemberId: null });
  });
});

describe("concurrency", () => {
  it("assigns once when the same lead is processed several times simultaneously", async () => {
    await addPending();
    const lead = await prisma.lead.findFirst();
    const results = await Promise.all(Array.from({ length: 4 }, () => allocateLead({ organizationId: org.id, leadId: lead.id })));
    expect(results.map((r) => r.outcome).sort()).toEqual(["ALREADY_HANDLED", "ALREADY_HANDLED", "ALREADY_HANDLED", "ASSIGNED"]);
    expect(await prisma.notification.count()).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: "lead.auto_assigned" } })).toBe(1);
  });

  it("spreads different leads evenly even when they are processed simultaneously", async () => {
    await addPending(6);
    const leads = await prisma.lead.findMany();
    await Promise.all(leads.map((lead) => allocateLead({ organizationId: org.id, leadId: lead.id })));
    expect(await prisma.lead.count({ where: { assignedMemberId: ravi.id } })).toBe(3);
    expect(await prisma.lead.count({ where: { assignedMemberId: sara.id } })).toBe(3);
  });
});

describe("eligibility and changes while waiting", () => {
  it("never picks admins, deactivated members or other organizations' employees", async () => {
    await prisma.organizationMember.updateMany({ where: { id: { in: [ravi.id, sara.id] } }, data: { isActive: false } });
    await addPending();
    const lead = await prisma.lead.findFirst();
    expect(await allocateLead({ organizationId: org.id, leadId: lead.id })).toEqual({ outcome: "NO_ELIGIBLE_EMPLOYEE" });
    expect(await getLead(lead.id)).toMatchObject({ allocationStatus: "NO_ELIGIBLE_EMPLOYEE", assignedMemberId: null });
    expect(await prisma.lead.count({ where: { assignedMemberId: otherEmployee.id } })).toBe(0);
  });

  it("leaves manually assigned, lost and no-longer-Pro leads alone", async () => {
    await addPending(3);
    const [manual, lost, expired] = await prisma.lead.findMany({ orderBy: { id: "asc" } });
    const run = (lead) => allocateLead({ organizationId: org.id, leadId: lead.id });

    await send(admin.agent, "post", url(`/leads/${manual.id}/assign`), { memberId: ravi.id });
    expect((await run(manual)).outcome).toBe("ALREADY_HANDLED");
    await send(admin.agent, "patch", url(`/leads/${lost.id}`), { status: "LOST" });
    expect((await run(lost)).outcome).toBe("NOT_NEEDED");
    await setSubscription(org.id, { plan: "PRO", expiresAt: new Date(Date.now() - 1000) });
    expect((await run(expired)).outcome).toBe("NOT_NEEDED");

    expect(await getLead(manual.id)).toMatchObject({ assignedMemberId: ravi.id });
    expect(await getLead(lost.id)).toMatchObject({ assignedMemberId: null, allocationStatus: "NOT_REQUESTED" });
    expect(await getLead(expired.id)).toMatchObject({ assignedMemberId: null, allocationStatus: "NOT_REQUESTED" });
    // Only the manual assignment told somebody; the skipped jobs did not.
    const notifications = await prisma.notification.findMany();
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({ memberId: ravi.id, relatedEntityId: manual.id, deduplicationKey: null });
  }, 60_000);

  it("does not request allocation when an assignee is chosen, the switch is off, or the plan is Free", async () => {
    expect(await createLead({ assignedMemberId: ravi.id })).toMatchObject({ allocationStatus: "ASSIGNED" });
    expect((await send(admin.agent, "patch", url(), { autoAllocationEnabled: false })).status).toBe(200);
    const off = await createLead();
    expect(off.allocationStatus).toBe("NOT_REQUESTED");
    expect((await send(admin.agent, "post", url(`/leads/${off.id}/allocate`))).body.error.code).toBe("AUTO_ALLOCATION_DISABLED");

    await setSubscription(org.id, { plan: "FREE", expiresAt: null });
    const enable = await send(admin.agent, "patch", url(), { autoAllocationEnabled: true });
    expect([enable.status, enable.body.error.code]).toEqual([403, "PRO_REQUIRED"]);
    await prisma.organization.update({ where: { id: org.id }, data: { autoAllocationEnabled: true } });
    expect((await createLead()).allocationStatus).toBe("NOT_REQUESTED");
    expect((await send(admin.agent, "post", url(`/leads/${off.id}/allocate`))).body.error.code).toBe("PRO_REQUIRED");
  });
});

describe("recovery", () => {
  it("keeps the lead PENDING when the queue is unavailable, and reconciliation queues it later", async () => {
    vi.spyOn(getLeadAllocationQueue(), "add").mockRejectedValueOnce(new Error("simulated Redis outage"));
    const lead = await createLead();
    expect(await getLeadAllocationQueue().getWaitingCount()).toBe(0);

    expect(await reconcilePendingAllocations()).toEqual({ found: 0, queued: 0 }); // too recent
    const later = new Date(Date.now() + 5 * 60_000);
    expect(await reconcilePendingAllocations(later)).toEqual({ found: 1, queued: 1 });
    worker = createLeadAllocationWorker();
    expect((await settled(lead.id)).allocationStatus).toBe("ASSIGNED");
  });

  it("answers the request even when Redis hangs instead of failing, and the lead waits as PENDING", async () => {
    // A frozen connection: the queue never answers (neither success nor error).
    vi.spyOn(getLeadAllocationQueue(), "getJob").mockReturnValueOnce(new Promise(() => {}));
    const started = Date.now();
    const lead = await createLead(); // expects 201
    expect(Date.now() - started).toBeLessThan(15_000); // 3 s queue timeout + a few database round trips
    expect(lead.allocationStatus).toBe("PENDING");
    expect(await getLeadAllocationQueue().getWaitingCount()).toBe(0);

    const later = new Date(Date.now() + 5 * 60_000);
    expect(await reconcilePendingAllocations(later)).toEqual({ found: 1, queued: 1 });
  });
});
