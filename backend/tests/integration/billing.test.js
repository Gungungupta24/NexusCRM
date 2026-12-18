import { checkoutResult, pay, razorpay, resetRazorpay, webhookDelivery } from "../helpers/fakeRazorpay.js";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { prisma } from "../../src/config/prisma.js";
import { checkExpiries } from "../../src/modules/billing/subscription.service.js";
import { addMember, createOrganization, inviteMember, registerAndLogin, send, setSubscription } from "../helpers/factories.js";
import { disconnectDatabase, resetDatabase } from "../helpers/testDb.js";

const app = createApp();
const DAY = 24 * 60 * 60 * 1000;
const PRICE = 49_900;
const daysFromNow = (days) => new Date(Date.now() + days * DAY);

let admin;
let org;
let base;

beforeEach(async () => {
  await resetDatabase();
  resetRazorpay();
  admin = await registerAndLogin(app, { name: "Asha Admin" });
  org = await createOrganization(admin.agent, "Org A");
  base = `/api/v1/organizations/${org.id}`;
});
afterAll(disconnectDatabase);

const createOrder = async (agent = admin.agent) => {
  const res = await send(agent, "post", `${base}/payments/create-order`, {});
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data;
};
const verify = (result, agent = admin.agent, url = base) => send(agent, "post", `${url}/payments/verify`, result);
const deliver = ({ body, headers }) => request(app).post("/api/v1/webhooks/razorpay").set(headers).send(body);
const subscription = () => prisma.subscription.findUniqueOrThrow({ where: { organizationId: org.id } });
const payments = () => prisma.payment.findMany({ where: { organizationId: org.id }, orderBy: { createdAt: "asc" } });
const notifications = (type) => prisma.notification.count({ where: { organizationId: org.id, type } });
const expectDays = (date, days) => expect(Math.abs(date - daysFromNow(days))).toBeLessThan(2 * 60 * 1000);
// Waits until `count` database sessions are blocked by a lock (in this test database).
const waitForLockWaiters = async (count) => {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const [{ waiting }] = await prisma.$queryRaw`
      SELECT count(*)::int AS waiting FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`;
    if (waiting >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`fewer than ${count} sessions ever waited for a lock`);
};
const expectError = (res, status, code) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  expect(res.body.error.code).toBe(code);
};

describe("buying Pro", () => {
  it("activates Pro for 30 days after a verified payment, and keeps the history", async () => {
    const before = await admin.agent.get(`${base}/subscription`);
    expect(before.body.data).toMatchObject({
      subscription: { effectivePlan: "FREE" },
      usage: { members: 1, activeCustomers: 0, activeLeads: 0 },
      plans: { PRO: { priceInPaise: PRICE, validityDays: 30 } },
      paymentsEnabled: true,
    });

    // A price sent by the client has no effect.
    const res = await send(admin.agent, "post", `${base}/payments/create-order`, { amount: 100, amountInPaise: 100 });
    const { order } = res.body.data;
    expect(order).toMatchObject({ amountInPaise: PRICE, currency: "INR", keyId: "rzp_test_unit" });
    expect(razorpay.orders.get(order.id).amount).toBe(PRICE);
    expect(res.text).not.toContain(process.env.RAZORPAY_KEY_SECRET);

    const payment = pay(order.id);
    const verified = await verify(checkoutResult(payment));
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);
    expect(verified.body.data.subscription).toMatchObject({ effectivePlan: "PRO", status: "ACTIVE" });
    expectDays((await subscription()).expiresAt, 30);
    expect(await notifications("PAYMENT_SUCCEEDED")).toBe(1);

    const history = await admin.agent.get(`${base}/payments`);
    expect(history.body.meta.total).toBe(1);
    expect(history.body.data.payments[0]).toMatchObject({
      status: "PAID",
      amountInPaise: PRICE,
      razorpayPaymentId: payment.id,
      initiatedBy: { user: { name: "Asha Admin" } },
    });

    // A Pro feature works now.
    const pro = await send(admin.agent, "patch", base, { autoAllocationEnabled: true });
    expect(pro.status).toBe(200);
  });

  it("rejects wrong signatures, amounts, currencies and payments without money", async () => {
    const { order } = await createOrder();
    const good = checkoutResult(pay(order.id));
    expectError(await verify({ ...good, razorpay_signature: "0".repeat(64) }), 400, "INVALID_PAYMENT_SIGNATURE");
    expectError(await verify({ ...good, razorpay_signature: "short" }), 400, "VALIDATION_ERROR");
    // A valid signature, but for another payment.
    expectError(await verify({ ...good, razorpay_payment_id: "pay_other" }), 400, "INVALID_PAYMENT_SIGNATURE");
    razorpay.payments.clear();

    expectError(await verify(checkoutResult(pay(order.id, { amount: 100 }))), 400, "PAYMENT_MISMATCH");
    expectError(await verify(checkoutResult(pay(order.id, { currency: "USD" }))), 400, "PAYMENT_MISMATCH");
    expectError(await verify(checkoutResult(pay(order.id, { status: "failed" }))), 409, "PAYMENT_NOT_CAPTURED");
    expect((await subscription()).plan).toBe("FREE");
    expect((await payments())[0].status).toBe("CREATED");
  });

  it("captures a payment that is only authorized", async () => {
    const { order } = await createOrder();
    const payment = pay(order.id, { status: "authorized" });
    expect((await verify(checkoutResult(payment))).status).toBe(200);
    expect(razorpay.payments.get(payment.id).status).toBe("captured");
    expect((await subscription()).plan).toBe("PRO");
  });

  it("applies one payment exactly once, whatever arrives and how often", async () => {
    const { order } = await createOrder();
    const payment = pay(order.id);
    const event = webhookDelivery("payment.captured", payment);
    const results = await Promise.all([
      verify(checkoutResult(payment)),
      verify(checkoutResult(payment)),
      deliver(event),
      deliver(event),
      deliver(webhookDelivery("payment.captured", payment)),
    ]);
    expect(results.map((res) => res.status)).toEqual([200, 200, 200, 200, 200]);
    await verify(checkoutResult(payment));
    await deliver(event);

    expectDays((await subscription()).expiresAt, 30); // not 60, 90, ...
    expect(await notifications("PAYMENT_SUCCEEDED")).toBe(1);
    expect(await prisma.auditLog.count({ where: { organizationId: org.id, action: { startsWith: "subscription." } } })).toBe(1);
  });

  it("adds the days of two different payments, even at the same moment", async () => {
    await setSubscription(org.id, { plan: "PRO", expiresAt: daysFromNow(10) });
    const first = pay((await createOrder()).order.id);
    // A second order next to the open one, as two simultaneous clicks would create it.
    const [row] = await payments();
    const { id: _id, razorpayOrderId: _order, ...copy } = row;
    razorpay.orders.set("order_second", { id: "order_second", amount: PRICE, currency: "INR" });
    await prisma.payment.create({ data: { ...copy, razorpayOrderId: "order_second" } });
    const second = pay("order_second");

    // Make the overlap certain instead of a question of timing: hold the subscription row until
    // both requests wait for it. With the row lock in applyPayment they wait before reading it;
    // without it, both would read the same expiry date and one payment's days would get lost.
    const { id: subscriptionId } = await subscription();
    let requests;
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Subscription" WHERE "id" = ${subscriptionId}::uuid FOR UPDATE`;
        requests = Promise.all([verify(checkoutResult(first)), verify(checkoutResult(second))]);
        await waitForLockWaiters(2);
      },
      { maxWait: 10_000, timeout: 40_000 },
    );
    const results = await requests;
    expect(results.map((res) => res.status)).toEqual([200, 200]);
    expectDays((await subscription()).expiresAt, 70);
    const [a, b] = (await payments()).toSorted((x, y) => x.periodStart - y.periodStart);
    expect(b.periodStart).toEqual(a.periodEnd);
  });

  it("uses an unpaid order again, and finds a payment nobody told us about", async () => {
    const { order } = await createOrder();
    expect((await createOrder()).order.id).toBe(order.id);
    expect(razorpay.orders.size).toBe(1);

    pay(order.id); // paid, but the browser was closed and no webhook arrived
    expect(await createOrder()).toEqual({ alreadyPaid: true });
    expectDays((await subscription()).expiresAt, 30);

    // Paid orders are not used again.
    expect((await createOrder()).order.id).not.toBe(order.id);
  });

  it("reports an outage of Razorpay and saves nothing; the payment can be verified later", async () => {
    razorpay.down = true;
    expectError(await send(admin.agent, "post", `${base}/payments/create-order`, {}), 502, "PAYMENT_PROVIDER_UNAVAILABLE");
    expect(await payments()).toHaveLength(0);

    razorpay.down = false;
    const result = checkoutResult(pay((await createOrder()).order.id));
    razorpay.down = true;
    expectError(await verify(result), 502, "PAYMENT_PROVIDER_UNAVAILABLE");
    razorpay.down = false;
    expect((await verify(result)).status).toBe(200);
  });
});

describe("permissions", () => {
  it("keeps employees and other organizations out", async () => {
    const employee = await registerAndLogin(app);
    await addMember(org.id, employee.user.id);
    const { order } = await createOrder();
    const result = checkoutResult(pay(order.id));

    for (const res of [
      await employee.agent.get(`${base}/subscription`),
      await employee.agent.get(`${base}/payments`),
      await send(employee.agent, "post", `${base}/payments/create-order`, {}),
      await verify(result, employee.agent),
    ]) {
      expectError(res, 403, "FORBIDDEN");
    }

    const other = await registerAndLogin(app);
    const otherOrg = await createOrganization(other.agent, "Org B");
    expect((await verify(result, other.agent)).status).toBe(404); // through our URL
    expect((await verify(result, other.agent, `/api/v1/organizations/${otherOrg.id}`)).status).toBe(404); // through their own
    expect((await other.agent.get(`/api/v1/organizations/${otherOrg.id}/payments`)).body.meta.total).toBe(0);
    expect(await prisma.subscription.count({ where: { plan: "PRO" } })).toBe(0);
  });
});

describe("webhook", () => {
  it("activates Pro without the browser, and ignores what isn't ours", async () => {
    const { order } = await createOrder();
    const payment = pay(order.id);
    const foreign = await deliver(webhookDelivery("payment.captured", { ...payment, order_id: "order_unknown" }));
    expect([foreign.status, foreign.body.data.outcome]).toEqual([200, "IGNORED"]);
    const otherEvent = await deliver(webhookDelivery("refund.created", payment));
    expect([otherEvent.status, otherEvent.body.data.outcome]).toEqual([200, "IGNORED"]);
    const cheap = await deliver(webhookDelivery("payment.captured", { ...payment, amount: 100 }));
    expect(cheap.body.data.outcome).toBe("IGNORED");
    expect((await subscription()).plan).toBe("FREE");

    // Razorpay sends no cookie and no Origin of ours.
    const { body, headers } = webhookDelivery("payment.captured", payment);
    const res = await deliver({ body, headers: { ...headers, Origin: "https://api.razorpay.com" } });
    expect([res.status, res.body.data.outcome]).toEqual([200, "APPLIED"]);
    expectDays((await subscription()).expiresAt, 30);
  });

  it("rejects unsigned and changed events", async () => {
    const { order } = await createOrder();
    const event = webhookDelivery("payment.captured", pay(order.id));
    const { "X-Razorpay-Signature": _signature, ...unsigned } = event.headers;
    expectError(await deliver({ body: event.body, headers: unsigned }), 400, "INVALID_WEBHOOK_SIGNATURE");
    expectError(await deliver({ ...event, body: `${event.body} ` }), 400, "INVALID_WEBHOOK_SIGNATURE");
    expectError(await deliver({ ...event, headers: { ...event.headers, "Content-Type": "text/plain" } }), 400, "INVALID_WEBHOOK_SIGNATURE");
    expect((await subscription()).plan).toBe("FREE");
  });

  it("records a failed attempt; a later success still counts, in any order of arrival", async () => {
    const { order } = await createOrder();
    const failed = webhookDelivery("payment.failed", pay(order.id, { status: "failed", error_description: "Declined by the bank" }));
    await deliver(failed);
    expect((await payments())[0]).toMatchObject({ status: "FAILED", failureReason: "Declined by the bank" });

    await deliver(webhookDelivery("payment.captured", pay(order.id)));
    expect((await payments())[0]).toMatchObject({ status: "PAID", failureReason: null });
    await deliver(webhookDelivery("payment.failed", pay(order.id, { status: "failed" }))); // arrives late
    expect((await payments())[0].status).toBe("PAID");
  });
});

describe("expiry", () => {
  it("falls back to Free by date alone, warns admins once and keeps the data", async () => {
    await setSubscription(org.id, { plan: "PRO", expiresAt: daysFromNow(2) });
    await checkExpiries();
    await checkExpiries();
    expect(await notifications("SUBSCRIPTION_EXPIRING")).toBe(1);
    expect((await subscription()).status).toBe("ACTIVE");

    await setSubscription(org.id, { plan: "PRO", expiresAt: new Date(Date.now() - 1000) });
    // Before any job has run:
    const overview = await admin.agent.get(`${base}/subscription`);
    expect(overview.body.data.subscription).toMatchObject({ effectivePlan: "FREE", status: "EXPIRED" });
    expectError(await send(admin.agent, "patch", base, { autoAllocationEnabled: true }), 403, "PRO_REQUIRED");

    expect((await checkExpiries()).expired).toBe(1);
    expect((await checkExpiries()).expired).toBe(0);
    expect((await subscription()).status).toBe("EXPIRED");
    expect(await notifications("SUBSCRIPTION_EXPIRING")).toBe(2);

    // Renewing starts today, not at the old expiry date.
    const payment = pay((await createOrder()).order.id);
    expect((await verify(checkoutResult(payment))).status).toBe(200);
    expectDays((await subscription()).expiresAt, 30);
    expect((await subscription()).status).toBe("ACTIVE");
  });
});

describe("member limits", () => {
  const addMembers = async (count, data) => {
    for (let i = 0; i < count; i += 1) {
      const { id } = await prisma.user.create({ data: { name: `Member ${i}`, email: `bulk.${Date.now()}.${i}@example.test`, passwordHash: "x" } });
      await addMember(org.id, id, data);
    }
  };
  const accept = (agent, token) => send(agent, "post", `/api/v1/invitations/${token}/accept`, {});

  it("allows 3 active members on Free, also for simultaneous acceptances and reactivation", async () => {
    await addMembers(1);
    const people = [await registerAndLogin(app), await registerAndLogin(app)];
    const invitations = [];
    for (const { user } of people) invitations.push(await inviteMember(admin.agent, org.id, { email: user.email }));

    const results = await Promise.all(people.map(({ agent }, i) => accept(agent, invitations[i].token)));
    expect(results.map((res) => res.status).sort()).toEqual([201, 403]);
    expect(results.find((res) => res.status === 403).body.error).toMatchObject({ code: "PLAN_LIMIT_REACHED", details: { limit: 3 } });
    expect(await prisma.organizationMember.count({ where: { organizationId: org.id, isActive: true } })).toBe(3);

    expectError(await send(admin.agent, "post", `${base}/invitations`, { email: "new@example.test", role: "EMPLOYEE" }), 403, "PLAN_LIMIT_REACHED");
    await addMembers(1, { isActive: false });
    const inactive = await prisma.organizationMember.findFirstOrThrow({ where: { organizationId: org.id, isActive: false } });
    expectError(await send(admin.agent, "patch", `${base}/members/${inactive.id}`, { isActive: true }), 403, "PLAN_LIMIT_REACHED");

    // The refused person can accept the same link after the upgrade.
    await setSubscription(org.id, { plan: "PRO", expiresAt: daysFromNow(30) });
    const refused = results.findIndex((res) => res.status === 403);
    expect((await accept(people[refused].agent, invitations[refused].token)).status).toBe(201);
  });

  it("allows 20 on Pro; after expiry everybody stays, but nobody can be added", async () => {
    await setSubscription(org.id, { plan: "PRO", expiresAt: daysFromNow(30) });
    await addMembers(19);
    const full = await send(admin.agent, "post", `${base}/invitations`, { email: "new@example.test", role: "EMPLOYEE" });
    expectError(full, 403, "PLAN_LIMIT_REACHED");
    expect(full.body.error.message).toContain("Pro plan allows up to 20");

    await setSubscription(org.id, { plan: "PRO", expiresAt: new Date(Date.now() - 1000) });
    const members = await admin.agent.get(`${base}/members?status=active`);
    expect(members.body.data.members).toHaveLength(20);
  });
});
