// The subscription cache and the expiry job, with a real Redis and worker.
import { clearTestKeys, closeTestRedis, withoutRedis } from "../helpers/testRedis.js";
import { checkoutResult, pay, resetRazorpay, webhookDelivery } from "../helpers/fakeRazorpay.js";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { createApp } from "../../src/app.js";
import { prisma } from "../../src/config/prisma.js";
import { redis } from "../../src/config/redis.js";
import { CHECK_EXPIRIES_JOB, closeSubscriptionsQueue, getSubscriptionsQueue } from "../../src/queues/subscriptions.queue.js";
import { createSubscriptionsWorker } from "../../src/workers/subscriptions.worker.js";
import { createOrganization, registerAndLogin, send, setSubscription } from "../helpers/factories.js";
import { assertSafeTestDatabase, disconnectDatabase, resetDatabase } from "../helpers/testDb.js";

const app = createApp();
let admin, org, base;

beforeAll(async () => {
  assertSafeTestDatabase();
  await redis.connect();
});
afterAll(async () => {
  await closeSubscriptionsQueue();
  await closeTestRedis();
  redis.disconnect();
  await disconnectDatabase();
});
beforeEach(async () => {
  await resetDatabase();
  await clearTestKeys();
  resetRazorpay();
  admin = await registerAndLogin(app);
  org = await createOrganization(admin.agent, "Org A");
  base = `/api/v1/organizations/${org.id}`;
});

const plan = async () => (await admin.agent.get(`${base}/subscription`)).body.data.subscription;
const buy = async () => pay((await send(admin.agent, "post", `${base}/payments/create-order`, {})).body.data.order.id);

it("caches the subscription, and a payment (browser or webhook) refreshes it at once", async () => {
  expect((await plan()).effectivePlan).toBe("FREE");
  const reads = vi.spyOn(prisma.subscription, "findUniqueOrThrow");
  await plan();
  expect(reads).not.toHaveBeenCalled(); // came from Redis
  reads.mockRestore();

  expect((await send(admin.agent, "post", `${base}/payments/verify`, checkoutResult(await buy()))).status).toBe(200);
  const first = await plan();
  expect(first.effectivePlan).toBe("PRO");

  const { body, headers } = webhookDelivery("payment.captured", await buy());
  await request(app).post("/api/v1/webhooks/razorpay").set(headers).send(body).expect(200);
  expect(new Date((await plan()).expiresAt) - new Date(first.expiresAt)).toBe(30 * 24 * 60 * 60 * 1000);
});

it("never grants Pro from a cached copy after the expiry date", async () => {
  await setSubscription(org.id, { plan: "PRO", expiresAt: new Date(Date.now() + 6_000) });
  expect((await plan()).effectivePlan).toBe("PRO"); // now cached for 60 seconds
  await new Promise((resolve) => setTimeout(resolve, 6_500));
  expect(await plan()).toMatchObject({ effectivePlan: "FREE", status: "EXPIRED" });
});

it("works without Redis", async () => {
  await withoutRedis(redis, async () => expect((await plan()).effectivePlan).toBe("FREE"));
});

it("marks ended plans in the worker", async () => {
  await setSubscription(org.id, { plan: "PRO", expiresAt: new Date(Date.now() - 1000) });
  const worker = createSubscriptionsWorker();
  try {
    await getSubscriptionsQueue().add(CHECK_EXPIRIES_JOB, {});
    await vi.waitFor(
      async () => expect((await prisma.subscription.findUnique({ where: { organizationId: org.id } })).status).toBe("EXPIRED"),
      { timeout: 30_000, interval: 500 },
    );
  } finally {
    await worker.close();
  }
  expect(await prisma.notification.count({ where: { organizationId: org.id, type: "SUBSCRIPTION_EXPIRING" } })).toBe(1);
});
