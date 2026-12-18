// Security sweep over EVERY tenant route, read from the Express routers themselves:
//  1. each route is classified below (admin-only or member); a new, unlisted route fails the test
//  2. a member of another organization gets 404 on every route of this organization
//  3. swapping in another organization's record ids (path or body) never works
//  4. none of this changes a single row of the attacked organization
//  5. an employee gets 403 on exactly the admin-only routes, and is let through on the others
import "../helpers/fakeRazorpay.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { prisma } from "../../src/config/prisma.js";
import { analyticsRouter } from "../../src/modules/analytics/analytics.routes.js";
import { paymentsRouter, subscriptionRouter } from "../../src/modules/billing/billing.routes.js";
import { customersRouter } from "../../src/modules/customers/customers.routes.js";
import { dealsRouter } from "../../src/modules/deals/deals.routes.js";
import { organizationInvitationsRouter } from "../../src/modules/invitations/invitations.routes.js";
import { leadsRouter } from "../../src/modules/leads/leads.routes.js";
import { membersRouter } from "../../src/modules/members/members.routes.js";
import { notificationsRouter } from "../../src/modules/notifications/notifications.routes.js";
import { organizationRouter } from "../../src/modules/organizations/organizations.routes.js";
import { tasksRouter } from "../../src/modules/tasks/tasks.routes.js";
import { tenantRouter } from "../../src/routes/index.js";
import { addMember, createOrganization, registerAndLogin, send, setSubscription } from "../helpers/factories.js";
import { assertSafeTestDatabase, disconnectDatabase, resetDatabase } from "../helpers/testDb.js";

const app = createApp();
const DAY = 24 * 60 * 60 * 1000;
const SWEEP_TIMEOUT = 600_000; // ~50 requests, each a few ~250 ms database round trips

const MOUNTS = [
  ["/analytics", analyticsRouter],
  ["/members", membersRouter],
  ["/invitations", organizationInvitationsRouter],
  ["/customers", customersRouter],
  ["/leads", leadsRouter],
  ["/deals", dealsRouter],
  ["/tasks", tasksRouter],
  ["/notifications", notificationsRouter],
  ["/subscription", subscriptionRouter],
  ["/payments", paymentsRouter],
  ["", organizationRouter],
];

// Every route actually registered, e.g. "PATCH /deals/:dealId/stage".
function registeredRoutes() {
  const routes = [];
  for (const [prefix, router] of MOUNTS) {
    for (const layer of router.stack) {
      if (!layer.route) continue; // router-level middleware such as requireRole
      const path = `${prefix}${layer.route.path}`.replace(/(.)\/$/, "$1");
      for (const method of Object.keys(layer.route.methods)) routes.push(`${method.toUpperCase()} ${path}`);
    }
  }
  return routes;
}

// Ids used in paths; `a` = the attacked organization, `b` = the attacker's own.
let a, b;
const future = () => new Date(Date.now() + 3 * DAY).toISOString();

/**
 * The permission table. access: "admin" = admins only, "member" = every active member (the
 * service may still narrow it to their own records). `body` is a valid request body for the
 * employee check; `attack` (optional) is a body that references the OTHER organization's records.
 * Routes run in this order for the employee, so converting the lead comes last.
 */
const TABLE = {
  "GET /analytics/dashboard": { access: "member" },
  "GET /analytics/sales": { access: "member" },
  "GET /analytics/employees": { access: "admin" },
  "GET /members": { access: "admin" },
  "PATCH /members/:memberId": { access: "admin", body: () => ({ isActive: false }) },
  "POST /invitations": { access: "admin", body: () => ({ email: "new.person@example.test" }) },
  "GET /invitations": { access: "admin" },
  "POST /invitations/:invitationId/revoke": { access: "admin" },
  "GET /customers": { access: "member" },
  "POST /customers": { access: "member", body: () => ({ name: "Sweep customer", phone: "+91 90000 00001" }) },
  "GET /customers/:customerId": { access: "member" },
  "PATCH /customers/:customerId": { access: "member", body: () => ({ phone: "+91 90000 00000" }) },
  "DELETE /customers/:customerId": { access: "admin" },
  "GET /customers/:customerId/notes": { access: "member" },
  "POST /customers/:customerId/notes": { access: "member", body: () => ({ body: "Called them" }) },
  "GET /leads": { access: "member" },
  "POST /leads": {
    access: "admin",
    body: () => ({ name: "Sweep lead", phone: "+91 90000 00001" }),
    attack: () => ({ name: "Sweep lead", phone: "+91 90000 00001", assignedMemberId: a.memberId }),
  },
  "GET /leads/:leadId": { access: "member" },
  "PATCH /leads/:leadId": { access: "member", body: () => ({ status: "CONTACTED" }) },
  "POST /leads/:leadId/assign": { access: "admin", body: (ids) => ({ memberId: ids.memberId }) },
  "POST /leads/:leadId/allocate": { access: "admin" },
  "DELETE /leads/:leadId": { access: "admin" },
  "GET /deals": { access: "member" },
  "POST /deals": {
    access: "member",
    body: (ids) => ({ title: "Sweep deal", customerId: ids.customerId, amount: "10.00" }),
    attack: () => ({ title: "Sweep deal", customerId: a.customerId, amount: "10.00" }),
  },
  "GET /deals/board": { access: "member" },
  "GET /deals/:dealId": { access: "member" },
  "PATCH /deals/:dealId": { access: "member", body: () => ({ title: "Renamed deal" }) },
  "PATCH /deals/:dealId/stage": { access: "member", body: () => ({ stage: "PROPOSAL" }) },
  "DELETE /deals/:dealId": { access: "admin" },
  "GET /deals/:dealId/activity": { access: "member" },
  "GET /tasks": { access: "member" },
  "POST /tasks": {
    access: "member",
    body: () => ({ title: "Sweep task", dueDate: future() }),
    attack: () => ({ title: "Sweep task", dueDate: future(), customerId: a.customerId }),
  },
  "GET /tasks/:taskId": { access: "member" },
  "PATCH /tasks/:taskId": {
    access: "member",
    body: () => ({ title: "Renamed task" }),
    attack: () => ({ assignedMemberId: a.memberId }), // with the attacker's own task id, below
  },
  "DELETE /tasks/:taskId": { access: "admin" },
  "GET /notifications": { access: "member" },
  "PATCH /notifications/read-all": { access: "member" },
  "PATCH /notifications/:notificationId/read": { access: "member" },
  "GET /subscription": { access: "admin" },
  "GET /payments": { access: "admin" },
  "POST /payments/create-order": { access: "admin" },
  "POST /payments/verify": {
    access: "admin",
    body: (ids) => ({ orderId: ids.orderId, paymentId: "pay_sweep", signature: "0".repeat(64) }),
    attack: () => ({ orderId: a.orderId, paymentId: "pay_sweep", signature: "0".repeat(64) }),
  },
  "GET /": { access: "member" },
  "PATCH /": { access: "admin", body: () => ({ description: "Changed" }) },
  "POST /leads/:leadId/convert": { access: "member" }, // last: a converted lead is read-only
};

const PARAM = {
  memberId: "memberId",
  invitationId: "invitationId",
  customerId: "customerId",
  leadId: "leadId",
  dealId: "dealId",
  taskId: "taskId",
  notificationId: "notificationId",
};
const url = (organizationId, route, ids) => {
  const [, path] = route.split(" ");
  const filled = path.replace(/:(\w+)/g, (_, name) => ids[PARAM[name]]);
  return `/api/v1/organizations/${organizationId}${filled === "/" ? "" : filled}`;
};
const call = (agent, route, organizationId, ids, body) => {
  const method = route.split(" ")[0].toLowerCase();
  return method === "get" ? agent.get(url(organizationId, route, ids)) : send(agent, method, url(organizationId, route, ids), body ?? {});
};
const isRouteMissing = (res) => res.status === 404 && /^Route /.test(res.body?.error?.message ?? "");

// Every row of the organization, in a stable order: compared before and after the attacks.
const TENANT_MODELS = ["organizationMember", "invitation", "customer", "customerNote", "lead", "deal", "task", "notification", "subscription", "payment", "auditLog"];
async function snapshot(organizationId) {
  const rows = {};
  rows.organization = await prisma.organization.findUnique({ where: { id: organizationId } });
  for (const model of TENANT_MODELS) {
    rows[model] = await prisma[model].findMany({ where: { organizationId }, orderBy: { id: "asc" } });
  }
  return rows;
}

// One organization with an admin, an employee and one record of each kind owned by the employee.
async function seedOrganization(name) {
  const admin = await registerAndLogin(app, { name: `${name} admin` });
  const employee = await registerAndLogin(app, { name: `${name} employee` });
  const org = await createOrganization(admin.agent, name);
  await setSubscription(org.id, { plan: "PRO", expiresAt: new Date(Date.now() + 30 * DAY) });
  const member = await addMember(org.id, employee.user.id);
  const adminMemberId = org.membership.memberId;
  const organizationId = org.id;

  const customer = await prisma.customer.create({ data: { organizationId, createdByMemberId: member.id, name: `${name} customer` } });
  const lead = await prisma.lead.create({ data: { organizationId, createdByMemberId: adminMemberId, assignedMemberId: member.id, name: `${name} lead` } });
  const deal = await prisma.deal.create({
    data: { organizationId, customerId: customer.id, createdByMemberId: member.id, assignedMemberId: member.id, title: `${name} deal`, amount: "100.00" },
  });
  const task = await prisma.task.create({
    data: { organizationId, createdByMemberId: adminMemberId, assignedMemberId: member.id, title: `${name} task`, dueDate: new Date(Date.now() + DAY) },
  });
  const notification = await prisma.notification.create({
    data: { organizationId, memberId: member.id, type: "SYSTEM", title: "Hello", message: "Welcome" },
  });
  const invitation = await send(admin.agent, "post", `/api/v1/organizations/${organizationId}/invitations`, { email: `${name.toLowerCase()}.invitee@example.test` });
  expect(invitation.status, JSON.stringify(invitation.body)).toBe(201);
  const subscription = await prisma.subscription.findUniqueOrThrow({ where: { organizationId } });
  const orderId = `order_${name.toLowerCase()}`;
  await prisma.payment.create({
    data: { organizationId, subscriptionId: subscription.id, initiatedByMemberId: adminMemberId, plan: "PRO", razorpayOrderId: orderId, amountInPaise: 49_900, currency: "INR" },
  });

  return {
    admin,
    employee,
    organizationId,
    adminMemberId,
    memberId: member.id,
    customerId: customer.id,
    leadId: lead.id,
    dealId: deal.id,
    taskId: task.id,
    notificationId: notification.id,
    invitationId: invitation.body.data.invitation.id,
    orderId,
  };
}

beforeAll(async () => {
  assertSafeTestDatabase();
  await resetDatabase();
  a = await seedOrganization("Alpha");
  b = await seedOrganization("Beta");
}, 120_000);
afterAll(disconnectDatabase);

describe("route inventory", () => {
  it("covers every router mounted on tenantRouter, and classifies every route", () => {
    const mounted = tenantRouter.stack.map((layer) => layer.handle);
    expect(new Set(mounted)).toEqual(new Set(MOUNTS.map(([, router]) => router)));

    const routes = registeredRoutes();
    const missing = routes.filter((route) => !(route in TABLE));
    const stale = Object.keys(TABLE).filter((route) => !routes.includes(route));
    expect({ missing, stale }).toEqual({ missing: [], stale: [] });
  });
});

describe("tenant isolation", () => {
  it("a member of another organization gets 404 on every route, and changes nothing", async () => {
    const before = await snapshot(a.organizationId);
    const failures = [];
    for (const [route, { body }] of Object.entries(TABLE)) {
      const res = await call(b.admin.agent, route, a.organizationId, a, body?.(a));
      if (res.status !== 404 || res.body.error?.message !== "Organization not found") failures.push(`${route}: ${res.status} ${JSON.stringify(res.body)}`);
    }
    expect(failures).toEqual([]);
    expect(await snapshot(a.organizationId)).toEqual(before);
  }, SWEEP_TIMEOUT);

  it("another organization's record ids never work, in the path or in the body, and change nothing", async () => {
    const before = await snapshot(a.organizationId);
    const failures = [];
    for (const [route, { body, attack }] of Object.entries(TABLE)) {
      const hasPathId = /:\w+/.test(route);
      if (!hasPathId && !attack) continue; // nothing to swap
      // Path ids from the attacked organization; for PATCH /tasks the attacker's own task, with a foreign assignee.
      const ids = route === "PATCH /tasks/:taskId" ? b : a;
      const res = await call(b.admin.agent, route, b.organizationId, ids, attack?.() ?? body?.(b));
      const refused = (res.status === 404 && !isRouteMissing(res)) || (attack && res.status === 400);
      if (!refused) failures.push(`${route}: ${res.status} ${JSON.stringify(res.body)}`);
    }
    expect(failures).toEqual([]);
    expect(await snapshot(a.organizationId)).toEqual(before);
  }, SWEEP_TIMEOUT);

  it("the organization's own admin reaches every GET route with the same ids (the URLs above are right)", async () => {
    const failures = [];
    for (const route of Object.keys(TABLE).filter((route) => route.startsWith("GET "))) {
      const res = await call(a.admin.agent, route, a.organizationId, a);
      if (res.status !== 200) failures.push(`${route}: ${res.status} ${JSON.stringify(res.body)}`);
    }
    expect(failures).toEqual([]);
  }, SWEEP_TIMEOUT);
});

describe("role permissions", () => {
  it("an employee gets 403 on exactly the admin-only routes, and can use the others on their own records", async () => {
    const before = await snapshot(a.organizationId);
    const failures = [];
    const adminRoutes = Object.entries(TABLE).filter(([, entry]) => entry.access === "admin");
    for (const [route, { body }] of adminRoutes) {
      const res = await call(a.employee.agent, route, a.organizationId, a, body?.(a));
      if (res.status !== 403) failures.push(`admin-only ${route}: ${res.status} ${JSON.stringify(res.body)}`);
    }
    // Refused requests changed nothing.
    expect(await snapshot(a.organizationId)).toEqual(before);

    const memberRoutes = Object.entries(TABLE).filter(([, entry]) => entry.access === "member");
    for (const [route, { body }] of memberRoutes) {
      const res = await call(a.employee.agent, route, a.organizationId, a, body?.(a));
      if (res.status < 200 || res.status >= 300) failures.push(`member ${route}: ${res.status} ${JSON.stringify(res.body)}`);
    }
    expect(failures).toEqual([]);
  }, SWEEP_TIMEOUT);
});
