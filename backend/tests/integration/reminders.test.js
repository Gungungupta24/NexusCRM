// Reminders: API -> delayed job in Redis -> worker -> notification and email.
import { closeFakeSmtp, emails, smtp } from "../helpers/fakeSmtp.js";
import { clearTestKeys, closeTestRedis } from "../helpers/testRedis.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/app.js";
import { prisma } from "../../src/config/prisma.js";
import { redis } from "../../src/config/redis.js";
import { processReminder, reconcileReminders } from "../../src/modules/tasks/reminders.service.js";
import { closeRemindersQueue, getRemindersQueue } from "../../src/queues/reminders.queue.js";
import { createRemindersWorker } from "../../src/workers/reminders.worker.js";
import { addMember, createOrganization, registerAndLogin, send, setSubscription } from "../helpers/factories.js";
import { assertSafeTestDatabase, disconnectDatabase, resetDatabase } from "../helpers/testDb.js";

const app = createApp();
const HOUR = 60 * 60 * 1000;
const at = (ms) => new Date(Date.now() + ms);
let admin, employee, org, member, worker;

beforeAll(async () => {
  assertSafeTestDatabase();
  await redis.connect();
});
afterAll(async () => {
  await closeRemindersQueue();
  await closeTestRedis();
  redis.disconnect();
  await closeFakeSmtp();
  await disconnectDatabase();
});
beforeEach(async () => {
  await resetDatabase();
  emails.length = 0;
  smtp.reject = false;
  admin = await registerAndLogin(app, { name: "Asha Admin" });
  employee = await registerAndLogin(app, { name: "Eli Employee" });
  org = await createOrganization(admin.agent, "Org A");
  member = await addMember(org.id, employee.user.id);
  await setSubscription(org.id, { plan: "PRO", expiresAt: at(24 * HOUR) });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await worker?.close();
  worker = null;
  await closeRemindersQueue();
  await clearTestKeys();
});

const url = (rest = "") => `/api/v1/organizations/${org.id}/tasks${rest}`;
async function createTask(reminderAt, body = {}) {
  const res = await send(employee.agent, "post", url(), { title: "Call Acme", dueDate: at(48 * HOUR).toISOString(), reminderAt: reminderAt.toISOString(), ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data.task;
}
async function patch(id, body) {
  const res = await send(employee.agent, "patch", url(`/${id}`), body);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.data.task;
}
const getTask = (id) => prisma.task.findUnique({ where: { id } });
const reminders = () => prisma.notification.findMany({ where: { type: "TASK_REMINDER" } });
const delayedJobs = async () => (await getRemindersQueue().getDelayed()).map((job) => [job.data.taskId, job.data.version]);
const run = (id, version) => processReminder({ organizationId: org.id, taskId: id, version });
const eventually = (check) => vi.waitFor(check, { timeout: 25_000, interval: 300 });

describe("through the queue", () => {
  it("notifies the assignee in the app and by email when the reminder is due, not earlier", async () => {
    worker = createRemindersWorker();
    const customer = await prisma.customer.create({ data: { organizationId: org.id, createdByMemberId: member.id, name: "Acme" } });
    const reminderAt = at(8_000);
    const task = await createTask(reminderAt, { customerId: customer.id });
    expect(await reminders()).toHaveLength(0);

    await eventually(async () => expect(emails).toHaveLength(1));
    const [notification, ...others] = await reminders();
    expect(others).toHaveLength(0);
    expect(notification).toMatchObject({ organizationId: org.id, memberId: member.id, message: "Call Acme (Acme)", relatedEntityId: task.id });
    expect(notification.createdAt.getTime()).toBeGreaterThanOrEqual(reminderAt.getTime() - 1_000);
    expect((await getTask(task.id)).reminderSentAt).not.toBeNull();
    expect(emails[0].to).toEqual([employee.user.email]);
    expect(emails[0].raw).toContain("Subject: Reminder: Call Acme");
  }, 60_000);

  it("replaces the job when the reminder moves, and removes it when the task is closed or deleted", async () => {
    const task = await createTask(at(HOUR));
    expect(await delayedJobs()).toEqual([[task.id, 0]]);
    await patch(task.id, { title: "New title" }); // unrelated change: same job
    expect(await delayedJobs()).toEqual([[task.id, 0]]);
    await patch(task.id, { reminderAt: at(2 * HOUR).toISOString() });
    expect(await delayedJobs()).toEqual([[task.id, 1]]);
    await patch(task.id, { status: "COMPLETED" });
    expect(await delayedJobs()).toEqual([]);
    await patch(task.id, { status: "PENDING" }); // reopened in time: the reminder is back
    expect(await delayedJobs()).toEqual([[task.id, 3]]);
    await patch(task.id, { reminderAt: null });
    expect(await delayedJobs()).toEqual([]);
    await patch(task.id, { reminderAt: at(HOUR).toISOString() });
    await send(admin.agent, "delete", url(`/${task.id}`));
    expect(await delayedJobs()).toEqual([]);
  }, 90_000);

  it("retries a failed email without a second notification", async () => {
    const task = await createTask(at(HOUR));
    smtp.reject = true;
    worker = createRemindersWorker();
    const queue = getRemindersQueue();
    const options = { attempts: 3, backoff: { type: "fixed", delay: 1_500 } };
    await queue.add("remind", { organizationId: org.id, taskId: task.id, version: 0 }, options);
    await eventually(async () => expect(await reminders()).toHaveLength(1));
    expect(emails).toHaveLength(0);
    smtp.reject = false;
    await eventually(async () => expect(emails).toHaveLength(1));
    expect(await reminders()).toHaveLength(1);

    // Jobs with broken data are not retried.
    await queue.add("remind", { taskId: task.id }, options);
    await eventually(async () => expect(await queue.getFailedCount()).toBe(1));
    expect((await queue.getFailed())[0].attemptsMade).toBe(1);
  }, 60_000);
});

// Jobs that could not be removed from Redis: the worker must ignore them.
describe("outdated jobs", () => {
  it("send nothing after the task was rescheduled, completed, cancelled or deleted", async () => {
    const moved = await createTask(at(HOUR));
    await patch(moved.id, { reminderAt: at(2 * HOUR).toISOString() });
    expect((await run(moved.id, 0)).outcome).toBe("OUTDATED");
    for (const status of ["COMPLETED", "CANCELLED"]) {
      const closed = await createTask(at(HOUR));
      await patch(closed.id, { status });
      expect((await run(closed.id, 0)).outcome).toBe("OUTDATED");
      expect((await run(closed.id, 1)).outcome).toBe("OUTDATED");
      // Reopened: the job from before is still outdated.
      await patch(closed.id, { status: "PENDING" });
      expect((await run(closed.id, 0)).outcome).toBe("OUTDATED");
    }
    await send(admin.agent, "delete", url(`/${moved.id}`));
    expect((await run(moved.id, 1)).outcome).toBe("TASK_DELETED");
    expect(await reminders()).toHaveLength(0);
    expect(emails).toHaveLength(0);
  }, 180_000); // about 12 API calls, each with several database and Redis round trips

  it("send nothing for expired Pro plans, deactivated members or another organization", async () => {
    const task = await createTask(at(HOUR));
    const other = await createOrganization(employee.agent, "Org B");
    expect((await processReminder({ organizationId: other.id, taskId: task.id, version: 0 })).outcome).toBe("TASK_DELETED");
    await setSubscription(org.id, { plan: "PRO", expiresAt: at(-1_000) });
    expect((await run(task.id, 0)).outcome).toBe("PRO_EXPIRED");
    await setSubscription(org.id, { plan: "PRO", expiresAt: at(HOUR) });
    await prisma.organizationMember.update({ where: { id: member.id }, data: { isActive: false } });
    expect((await run(task.id, 0)).outcome).toBe("ASSIGNEE_INACTIVE");
    expect(await reminders()).toHaveLength(0);
    expect(emails).toHaveLength(0);
  }, 60_000);

  it("create one notification when the same reminder is processed several times at once", async () => {
    const task = await createTask(at(HOUR));
    await Promise.all(Array.from({ length: 4 }, () => run(task.id, 0)));
    expect(await reminders()).toHaveLength(1);
  });
});

describe("rescheduling and recovery", () => {
  it("sends a new reminder after the first one was sent, and drops one that passed while the task was closed", async () => {
    const task = await createTask(at(HOUR));
    await run(task.id, 0);
    expect(await patch(task.id, { reminderAt: at(2 * HOUR).toISOString() })).toMatchObject({ reminderSentAt: null });
    await run(task.id, 1);
    expect(await reminders()).toHaveLength(2);

    const closed = await createTask(at(HOUR));
    await patch(closed.id, { status: "COMPLETED" });
    await prisma.task.update({ where: { id: closed.id }, data: { reminderAt: at(-HOUR) } });
    expect(await patch(closed.id, { status: "PENDING" })).toMatchObject({ reminderAt: null });
  }, 60_000);

  it("queues reminders again whose job was never added, but not finished or very old ones", async () => {
    vi.spyOn(getRemindersQueue(), "add").mockRejectedValueOnce(new Error("simulated Redis outage"));
    const task = await createTask(at(HOUR)); // saved although the queue failed
    expect(await delayedJobs()).toEqual([]);
    expect(await reconcileReminders()).toEqual({ found: 0, queued: 0 }); // not due soon yet
    const nearlyDue = at(50 * 60_000);
    expect(await reconcileReminders(nearlyDue)).toEqual({ found: 1, queued: 1 });
    expect(await reconcileReminders(nearlyDue)).toEqual({ found: 1, queued: 1 });
    expect(await delayedJobs()).toEqual([[task.id, 0]]); // the second run added nothing
    expect(await reconcileReminders(at(30 * HOUR))).toEqual({ found: 0, queued: 0 });
    await run(task.id, 0);
    expect(await reconcileReminders(nearlyDue)).toEqual({ found: 0, queued: 0 });
  }, 60_000);
});
