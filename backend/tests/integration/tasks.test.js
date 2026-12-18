// Tasks and notifications through the API: CRUD, employee rules, tenant isolation.
// Reminders (queue, worker, email) are in reminders.test.js.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { prisma } from "../../src/config/prisma.js";
import { addMember, createOrganization, registerAndLogin, send } from "../helpers/factories.js";
import { assertSafeTestDatabase, disconnectDatabase, resetDatabase } from "../helpers/testDb.js";

const app = createApp();
const DAY = 24 * 60 * 60 * 1000;
const inDays = (days) => new Date(Date.now() + days * DAY);
let admin, employee, outsider, org, otherOrg, member, adminMemberId;

beforeAll(() => assertSafeTestDatabase());
afterAll(() => disconnectDatabase());
beforeEach(async () => {
  await resetDatabase();
  admin = await registerAndLogin(app, { name: "Asha Admin" });
  employee = await registerAndLogin(app, { name: "Eli Employee" });
  outsider = await registerAndLogin(app, { name: "Omar Outsider" });
  org = await createOrganization(admin.agent, "Org A");
  otherOrg = await createOrganization(outsider.agent, "Org B");
  member = await addMember(org.id, employee.user.id);
  adminMemberId = org.membership.memberId;
});

const base = (organizationId = org.id) => `/api/v1/organizations/${organizationId}`;
const post = (agent, body, organizationId) =>
  send(agent, "post", `${base(organizationId)}/tasks`, { title: "Task", dueDate: inDays(2).toISOString(), ...body });
const patch = (agent, id, body, organizationId) => send(agent, "patch", `${base(organizationId)}/tasks/${id}`, body);
const list = async (agent, query = "") => {
  const res = await agent.get(`${base()}/tasks${query}`);
  expect(res.status).toBe(200);
  return res.body.data.tasks.map((task) => task.title);
};
const addTask = (data) =>
  prisma.task.create({
    data: { organizationId: org.id, assignedMemberId: adminMemberId, createdByMemberId: adminMemberId, title: "Task", dueDate: inDays(1), ...data },
  });
const addCustomer = (name, organizationId = org.id, createdByMemberId = adminMemberId) =>
  prisma.customer.create({ data: { organizationId, createdByMemberId, name } });
const addLead = (name, assignedMemberId = null, organizationId = org.id, createdByMemberId = adminMemberId) =>
  prisma.lead.create({ data: { organizationId, createdByMemberId, assignedMemberId, name } });
const code = (res) => [res.status, res.body.error?.code];

describe("tasks", () => {
  it("are created, edited, completed, reopened and deleted, with an audit trail", async () => {
    const customer = await addCustomer("Acme");
    // An offset is accepted and stored as UTC.
    const created = await post(admin.agent, { title: " Call ", description: "", dueDate: "2030-01-01T09:00:00+05:30", customerId: customer.id });
    expect(created.status).toBe(201);
    const { task } = created.body.data;
    expect(task).toMatchObject({
      title: "Call", description: null, status: "PENDING", dueDate: "2030-01-01T03:30:00.000Z", reminderAt: null, completedAt: null,
      customer: { id: customer.id, name: "Acme" }, lead: null, assignedMember: { id: adminMemberId },
    });
    expect(task).not.toHaveProperty("reminderVersion");

    const same = await patch(admin.agent, task.id, { title: "Call", dueDate: "2030-01-01T03:30:00Z" });
    expect(same.body.data.task.updatedAt).toBe(task.updatedAt); // same values: no-op
    expect((await patch(admin.agent, task.id, { status: "COMPLETED" })).body.data.task.completedAt).not.toBeNull();
    expect((await patch(admin.agent, task.id, { status: "IN_PROGRESS" })).body.data.task).toMatchObject({ status: "IN_PROGRESS", completedAt: null });
    expect((await send(admin.agent, "delete", `${base()}/tasks/${task.id}`)).status).toBe(200);
    expect((await admin.agent.get(`${base()}/tasks/${task.id}`)).status).toBe(404);

    const audit = await prisma.auditLog.findMany({ where: { entityType: "TASK" }, orderBy: { createdAt: "asc" } });
    expect(audit.map((entry) => entry.action)).toEqual(["task.created", "task.updated", "task.updated", "task.deleted"]);
    expect(audit[1].metadata.status).toEqual({ from: "PENDING", to: "COMPLETED" });
  });

  it("reject invalid input", async () => {
    const [customer, lead, foreign] = [await addCustomer("C"), await addLead("L"), await addCustomer("F", otherOrg.id, otherOrg.membership.memberId)];
    const task = await addTask();
    for (const body of [
      { title: " " },
      { dueDate: "2030-01-01" },
      { dueDate: "2030-01-01T09:00:00" }, // no offset: which time zone?
      { dueDate: undefined },
      { status: "COMPLETED" },
      { customerId: customer.id, leadId: lead.id },
      { reminderAt: inDays(-1).toISOString() },
      { reminderAt: inDays(400).toISOString(), dueDate: inDays(500).toISOString() },
      { organizationId: otherOrg.id },
    ]) expect(code(await post(admin.agent, body)), JSON.stringify(body)).toEqual([400, "VALIDATION_ERROR"]);

    expect(code(await post(admin.agent, { reminderAt: inDays(3).toISOString() }))).toEqual([400, "REMINDER_AFTER_DUE_DATE"]);
    expect(code(await post(admin.agent, { customerId: foreign.id }))).toEqual([400, "INVALID_CUSTOMER"]);
    expect(code(await post(admin.agent, { assignedMemberId: otherOrg.membership.memberId }))).toEqual([400, "INVALID_ASSIGNEE"]);
    expect(code(await patch(admin.agent, task.id, {}))).toEqual([400, "VALIDATION_ERROR"]);
    expect(code(await patch(admin.agent, task.id, { customerId: customer.id }))).toEqual([400, "VALIDATION_ERROR"]);
    // Reminders are a Pro feature, and this organization is on the Free plan.
    expect(code(await post(admin.agent, { reminderAt: inDays(1).toISOString() }))).toEqual([403, "PRO_REQUIRED"]);
    expect(await prisma.task.count()).toBe(1);
  });

  it("are filtered by status, overdue, record and search, most urgent first", async () => {
    const customer = await addCustomer("Acme");
    await addTask({ title: "Late", dueDate: inDays(-1), status: "IN_PROGRESS" });
    await addTask({ title: "Later", dueDate: inDays(5), customerId: customer.id });
    await addTask({ title: "Soon", dueDate: inDays(1), assignedMemberId: member.id });
    await addTask({ title: "Done late", dueDate: inDays(-2), status: "COMPLETED" });

    expect(await list(admin.agent)).toEqual(["Later", "Soon", "Late", "Done late"]);
    expect(await list(admin.agent, "?status=OPEN")).toEqual(["Late", "Soon", "Later"]);
    expect(await list(admin.agent, "?status=OVERDUE")).toEqual(["Late"]); // finished tasks are never overdue
    expect(await list(admin.agent, "?status=COMPLETED")).toEqual(["Done late"]);
    expect(await list(admin.agent, `?customerId=${customer.id}`)).toEqual(["Later"]);
    expect(await list(admin.agent, `?assignedMemberId=${member.id}`)).toEqual(["Soon"]);
    expect(await list(admin.agent, "?search=LATE&status=OPEN&page=2&pageSize=1")).toEqual(["Later"]);
    expect((await admin.agent.get(`${base()}/analytics/dashboard`)).body.data.dashboard.tasks).toEqual({ open: 3, overdue: 1 });
    expect((await employee.agent.get(`${base()}/analytics/dashboard`)).body.data.dashboard.tasks).toEqual({ open: 1, overdue: 0 });
  });
});

describe("employee access", () => {
  it("covers only their own tasks, customers and leads", async () => {
    const hidden = await addCustomer("Hidden");
    const ownLead = await addLead("Own lead", member.id);
    const otherLead = await addLead("Other lead");
    const other = await addTask({ title: "Other" });

    const created = await post(employee.agent, { title: "Mine", leadId: ownLead.id });
    expect(created.body.data.task).toMatchObject({ assignedMember: { id: member.id }, lead: { id: ownLead.id } });
    const mine = created.body.data.task;
    expect(code(await post(employee.agent, { customerId: hidden.id }))).toEqual([400, "INVALID_CUSTOMER"]);
    expect(code(await post(employee.agent, { leadId: otherLead.id }))).toEqual([400, "INVALID_LEAD"]);
    expect((await post(employee.agent, { assignedMemberId: adminMemberId })).status).toBe(403);

    expect(await list(employee.agent)).toEqual(["Mine"]);
    expect(await list(employee.agent, `?assignedMemberId=${adminMemberId}`)).toEqual([]);
    expect((await employee.agent.get(`${base()}/tasks/${other.id}`)).status).toBe(404);
    expect((await patch(employee.agent, other.id, { status: "COMPLETED" })).status).toBe(404);
    expect((await patch(employee.agent, mine.id, { status: "COMPLETED" })).status).toBe(200);
    expect((await patch(employee.agent, mine.id, { assignedMemberId: adminMemberId })).status).toBe(403);
    expect((await send(employee.agent, "delete", `${base()}/tasks/${mine.id}`)).status).toBe(403);
  }, 60_000);

  it("includes the customer of an assigned task, until the task is given to someone else", async () => {
    const customer = await addCustomer("Acme");
    const customerStatus = async () => (await employee.agent.get(`${base()}/customers/${customer.id}`)).status;
    expect(await customerStatus()).toBe(404);
    const { task } = (await post(admin.agent, { customerId: customer.id, assignedMemberId: member.id })).body.data;
    expect(await customerStatus()).toBe(200);
    await patch(admin.agent, task.id, { assignedMemberId: adminMemberId });
    expect(await customerStatus()).toBe(404);
  });

  it("allows a task about a lead only for the lead's own employee or an admin", async () => {
    const lead = await addLead("Lead");
    expect(code(await post(admin.agent, { leadId: lead.id, assignedMemberId: member.id }))).toEqual([400, "INVALID_ASSIGNEE"]);
    const { task } = (await post(admin.agent, { leadId: lead.id })).body.data;
    expect(code(await patch(admin.agent, task.id, { assignedMemberId: member.id }))).toEqual([400, "INVALID_ASSIGNEE"]);
    await prisma.lead.update({ where: { id: lead.id }, data: { assignedMemberId: member.id } });
    expect((await patch(admin.agent, task.id, { assignedMemberId: member.id })).status).toBe(200);
  });
});

describe("tenant isolation", () => {
  it("rejects every operation on another organization's task, through either URL", async () => {
    const foreignMemberId = otherOrg.membership.memberId;
    const foreign = await addTask({ organizationId: otherOrg.id, assignedMemberId: foreignMemberId, createdByMemberId: foreignMemberId, title: "Foreign" });
    for (const organizationId of [org.id, otherOrg.id]) {
      for (const res of [
        await admin.agent.get(`${base(organizationId)}/tasks/${foreign.id}`),
        await patch(admin.agent, foreign.id, { title: "Hacked" }, organizationId),
        await send(admin.agent, "delete", `${base(organizationId)}/tasks/${foreign.id}`),
      ]) expect(res.status).toBe(404);
    }
    expect(await list(admin.agent)).toEqual([]);
    expect((await prisma.task.findUnique({ where: { id: foreign.id } })).title).toBe("Foreign");
  });
});

describe("notifications", () => {
  const inbox = async (agent) => (await agent.get(`${base()}/notifications`)).body.data;

  it("tell people about leads and tasks they get from somebody else", async () => {
    const lead = (await send(admin.agent, "post", `${base()}/leads`, { name: "Kavya", phone: "+91 90000 00001", assignedMemberId: member.id })).body.data.lead;
    const second = await addLead("Meera");
    await send(admin.agent, "post", `${base()}/leads/${second.id}/assign`, { memberId: member.id });
    await send(admin.agent, "post", `${base()}/leads/${second.id}/assign`, { memberId: member.id }); // repeated: no news
    const { task } = (await post(admin.agent, { title: "Call", assignedMemberId: member.id })).body.data;
    await post(admin.agent, { title: "My own" });
    await post(employee.agent, { title: "My own" });

    const { notifications, unreadCount } = await inbox(employee.agent);
    expect(unreadCount).toBe(3);
    expect(notifications.map((item) => [item.type, item.message, item.relatedEntityId])).toEqual([
      ["TASK_ASSIGNED", "Call", task.id],
      ["LEAD_ASSIGNED", "Meera", second.id],
      ["LEAD_ASSIGNED", "Kavya", lead.id],
    ]);
    expect(await inbox(admin.agent)).toMatchObject({ notifications: [], unreadCount: 0 });
  }, 60_000);

  it("can be read only by their recipient, one by one or all at once", async () => {
    const add = (title, memberId = member.id) =>
      prisma.notification.create({ data: { organizationId: org.id, memberId, type: "SYSTEM", title, message: title } });
    const [first, , adminsOwn] = [await add("1"), await add("2"), await add("3", adminMemberId)];
    await add("4");
    const read = (agent, id, organizationId) => send(agent, "patch", `${base(organizationId)}/notifications/${id}/read`);

    expect((await read(employee.agent, first.id)).body.data.notification.isRead).toBe(true);
    const { readAt } = await prisma.notification.findUnique({ where: { id: first.id } });
    await read(employee.agent, first.id);
    expect((await prisma.notification.findUnique({ where: { id: first.id } })).readAt).toEqual(readAt);
    expect((await inbox(employee.agent)).unreadCount).toBe(2);

    // Not even an admin reads somebody else's notifications.
    expect((await read(admin.agent, first.id)).status).toBe(404);
    expect((await read(employee.agent, adminsOwn.id)).status).toBe(404);
    expect((await read(outsider.agent, first.id, otherOrg.id)).status).toBe(404);

    expect((await send(employee.agent, "patch", `${base()}/notifications/read-all`)).body.data).toEqual({ updated: 2 });
    expect((await inbox(employee.agent)).unreadCount).toBe(0);
    expect((await inbox(admin.agent)).unreadCount).toBe(1);
  }, 60_000);
});

describe("tasks follow their customer or lead", () => {
  const archive = (kind, id) => send(admin.agent, "delete", `${base()}/${kind}/${id}`);
  const getTask = (id) => prisma.task.findUnique({ where: { id } });

  it("archiving a customer or lead cancels its open tasks (reminders too) and leaves the rest", async () => {
    const [customer, other] = [await addCustomer("Acme"), await addCustomer("Other")];
    const open = await addTask({ customerId: customer.id, reminderAt: inDays(0.5), status: "IN_PROGRESS" });
    const done = await addTask({ customerId: customer.id, status: "COMPLETED", completedAt: new Date() });
    const unrelated = await addTask({ customerId: other.id });

    const res = await archive("customers", customer.id);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.customer).toMatchObject({ cancelledTasks: 1 });
    expect(await getTask(open.id)).toMatchObject({ status: "CANCELLED", completedAt: null, reminderVersion: 1 }); // queued reminder now ignored
    expect((await getTask(done.id)).status).toBe("COMPLETED");
    expect((await getTask(unrelated.id)).status).toBe("PENDING");
    const audit = await prisma.auditLog.findFirst({ where: { entityId: open.id, action: "task.updated" } });
    expect(audit.metadata).toMatchObject({ status: { from: "IN_PROGRESS", to: "CANCELLED" }, reason: "customer.archived" });
    expect(code(await patch(admin.agent, open.id, { status: "PENDING" }))).toEqual([409, "RECORD_ARCHIVED"]);

    const lead = await addLead("Kavya", member.id);
    const leadTask = await addTask({ leadId: lead.id, assignedMemberId: member.id });
    const archived = await archive("leads", lead.id);
    expect(archived.status, JSON.stringify(archived.body)).toBe(200);
    expect(archived.body.data.lead.cancelledTasks).toBe(1);
    expect((await getTask(leadTask.id)).status).toBe("CANCELLED");
    expect(code(await patch(admin.agent, leadTask.id, { status: "IN_PROGRESS" }))).toEqual([409, "RECORD_ARCHIVED"]);
  });

  it("reassigning a lead moves the previous employee's open tasks on it, and tells the new one", async () => {
    const second = await registerAndLogin(app, { name: "Sana Second" });
    const secondMember = await addMember(org.id, second.user.id);
    const lead = await addLead("Kavya", member.id);
    const mine = await addTask({ leadId: lead.id, assignedMemberId: member.id, title: "Call Kavya" });
    const finished = await addTask({ leadId: lead.id, assignedMemberId: member.id, status: "COMPLETED", completedAt: new Date() });
    const admins = await addTask({ leadId: lead.id, assignedMemberId: adminMemberId });
    const elsewhere = await addTask({ assignedMemberId: member.id });

    const assign = (memberId) => send(admin.agent, "post", `${base()}/leads/${lead.id}/assign`, { memberId });
    expect((await assign(secondMember.id)).status).toBe(200);
    expect((await getTask(mine.id)).assignedMemberId).toBe(secondMember.id);
    expect((await getTask(finished.id)).assignedMemberId).toBe(member.id);
    expect((await getTask(admins.id)).assignedMemberId).toBe(adminMemberId);
    expect((await getTask(elsewhere.id)).assignedMemberId).toBe(member.id);
    const notes = await prisma.notification.findMany({ where: { memberId: secondMember.id, type: "TASK_ASSIGNED" } });
    expect(notes.map((note) => note.relatedEntityId)).toEqual([mine.id]);
    expect((await second.agent.get(`${base()}/tasks/${mine.id}`)).status).toBe(200);
    expect((await employee.agent.get(`${base()}/tasks/${mine.id}`)).status).toBe(404);

    // Unassigned: the tasks go to the admin who did it, without notifying them about it.
    expect((await assign(null)).status).toBe(200);
    expect((await getTask(mine.id)).assignedMemberId).toBe(adminMemberId);
    expect(await prisma.notification.count({ where: { memberId: adminMemberId, type: "TASK_ASSIGNED" } })).toBe(0);
  });

  it("never leaves an open task on a customer archived at the same moment", async () => {
    for (let round = 0; round < 3; round++) {
      const customer = await addCustomer(`Race ${round}`);
      const [archived, created] = await Promise.all([
        archive("customers", customer.id),
        post(admin.agent, { title: `Race task ${round}`, customerId: customer.id }),
      ]);
      expect(archived.status).toBe(200);
      // Either the task was created first and then cancelled, or it was refused (customer archived).
      if (created.status === 201) expect((await getTask(created.body.data.task.id)).status, `round ${round}`).toBe("CANCELLED");
      else expect(code(created)).toEqual([400, "INVALID_CUSTOMER"]);
    }
    expect(await prisma.task.count({ where: { status: { in: ["PENDING", "IN_PROGRESS"] } } })).toBe(0);
  }, 120_000);
});
