// Buying Pro: a one-time Razorpay payment for a fixed number of days.
//
//   1. createPaymentOrder   we choose the price and create an order at Razorpay
//   2. (browser)            Razorpay Checkout collects the money
//   3. verifyPayment        the browser reports success; we check that it's true
//      handleWebhookEvent   Razorpay reports it as well, even if the browser was closed
//   4. applyPayment         both end here, and it activates Pro exactly once
import { env } from "../../config/env.js";
import { hasProAccess, PLANS } from "../../config/plans.js";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../utils/AppError.js";
import { paginationMeta, toSkipTake } from "../../utils/listing.js";
import { TRANSACTION_OPTIONS } from "../../utils/transaction.js";
import * as razorpay from "./razorpay.js";
import { invalidateSubscription, notifyAdmins } from "./subscription.service.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const REUSE_ORDER_MS = DAY_MS;

function assertPaymentsEnabled() {
  if (!razorpay.paymentsEnabled) {
    throw new AppError(503, "PAYMENTS_NOT_CONFIGURED", "Payments are not set up on this server yet");
  }
}

/**
 * Activates or extends Pro for one captured payment. Safe to call any number of times.
 *
 * Lock order: the payment row, then the subscription row.
 *  - Payment: the browser's confirmation and the webhook often arrive at the same moment. The
 *    second one waits here, then finds PAID and changes nothing.
 *  - Subscription: two different payments of one organization take turns, so both add their days.
 */
async function applyPayment(tx, { orderId, paymentId }) {
  await tx.$queryRaw`SELECT "id" FROM "Payment" WHERE "razorpayOrderId" = ${orderId} FOR UPDATE`;
  const payment = await tx.payment.findUniqueOrThrow({ where: { razorpayOrderId: orderId } });
  if (payment.status === "PAID") {
    if (payment.razorpayPaymentId !== paymentId) {
      // Razorpay accepts one payment per order, so this needs a person (and maybe a refund).
      console.error(`[billing] order ${orderId} was already paid by ${payment.razorpayPaymentId}, but got ${paymentId} too`);
    }
    return false;
  }

  const { subscriptionId, organizationId } = payment;
  await tx.$queryRaw`SELECT "id" FROM "Subscription" WHERE "id" = ${subscriptionId}::uuid FOR UPDATE`;
  const subscription = await tx.subscription.findUniqueOrThrow({ where: { id: subscriptionId } });

  // Renewing early must not cost days: the new period starts when the current one ends.
  const now = new Date();
  const extending = hasProAccess(subscription, now);
  const periodStart = extending ? subscription.expiresAt : now;
  const periodEnd = new Date(periodStart.getTime() + PLANS[payment.plan].validityDays * DAY_MS);

  await tx.subscription.update({
    where: { id: subscriptionId },
    data: { plan: payment.plan, status: "ACTIVE", expiresAt: periodEnd, ...(extending ? {} : { startsAt: now }) },
  });
  await tx.payment.update({
    where: { id: payment.id },
    data: { status: "PAID", razorpayPaymentId: paymentId, failureReason: null, periodStart, periodEnd, processedAt: now },
  });
  await notifyAdmins(tx, {
    organizationId,
    type: "PAYMENT_SUCCEEDED",
    title: extending ? "Pro plan extended" : "Pro plan activated",
    message: `Your payment was received. ${PLANS[payment.plan].validityDays} days of Pro were added.`,
    relatedEntityType: "PAYMENT",
    relatedEntityId: payment.id,
    deduplicationKey: `payment:${payment.id}`,
  });
  await tx.auditLog.create({
    data: {
      organizationId,
      action: extending ? "subscription.extended" : "subscription.activated",
      entityType: "SUBSCRIPTION",
      entityId: subscriptionId,
      metadata: { paymentId: payment.id, periodStart, periodEnd },
    },
  });
  return true;
}

// Does the payment Razorpay describes belong to our order, with exactly our price?
function matches(payment, entity) {
  const ok =
    entity.order_id === payment.razorpayOrderId && entity.amount === payment.amountInPaise && entity.currency === payment.currency;
  if (!ok) console.error(`[billing] payment ${entity.id} does not match order ${payment.razorpayOrderId}: not applied`);
  return ok;
}

// "authorized" = the bank has reserved the money, "captured" = we get it. Accounts normally
// capture automatically; this covers accounts that don't, and being faster than Razorpay.
async function ensureCaptured(entity) {
  if (entity.status !== "authorized") return entity;
  try {
    return await razorpay.capturePayment(entity);
  } catch {
    return razorpay.fetchPayment(entity.id); // probably captured in the meantime
  }
}

/** Returns true if the payment was captured and Pro is active, false if there is no money (yet). */
async function settle(payment, entity) {
  if (!matches(payment, entity)) throw new AppError(400, "PAYMENT_MISMATCH", "This payment doesn't match the order");
  const current = await ensureCaptured(entity);
  if (current.status !== "captured") return false;
  await prisma.$transaction(
    (tx) => applyPayment(tx, { orderId: payment.razorpayOrderId, paymentId: current.id }),
    TRANSACTION_OPTIONS,
  );
  await invalidateSubscription(payment.organizationId);
  return true;
}

/**
 * Starts a purchase. The request contains no amount: the price always comes from config/plans.js.
 *
 * An unpaid order from the last 24 hours is used again. That prevents paying twice: if somebody
 * paid but we never heard of it (browser closed, no webhook), the payment is found here and
 * activated instead of asking for money again.
 */
export async function createPaymentOrder({ organizationId, memberId }) {
  assertPaymentsEnabled();
  const plan = "PRO";
  const { priceInPaise, currency } = PLANS[plan];

  const open = await prisma.payment.findFirst({
    where: {
      organizationId,
      plan,
      amountInPaise: priceInPaise,
      currency,
      status: { not: "PAID" },
      createdAt: { gt: new Date(Date.now() - REUSE_ORDER_MS) },
    },
    orderBy: { createdAt: "desc" },
  });
  if (open) {
    const attempts = await razorpay.fetchOrderPayments(open.razorpayOrderId);
    const successful = attempts.find(({ status }) => status === "captured" || status === "authorized");
    if (successful && (await settle(open, successful))) return { alreadyPaid: true };
  }

  let orderId = open?.razorpayOrderId;
  if (!orderId) {
    const order = await razorpay.createOrder({ amount: priceInPaise, currency, notes: { organizationId } });
    orderId = order.id;
    const { id: subscriptionId } = await prisma.subscription.findUniqueOrThrow({ where: { organizationId }, select: { id: true } });
    // Saved before the browser gets the order id, so nobody can pay an order we don't know.
    await prisma.payment.create({
      data: { organizationId, subscriptionId, initiatedByMemberId: memberId, plan, razorpayOrderId: orderId, amountInPaise: priceInPaise, currency },
    });
  }
  return {
    alreadyPaid: false,
    order: { id: orderId, amountInPaise: priceInPaise, currency, keyId: env.RAZORPAY_KEY_ID, planName: PLANS[plan].name },
  };
}

/** The browser says "paid". Nothing it sends is trusted until the signature and Razorpay confirm it. */
export async function verifyPayment({ organizationId, orderId, paymentId, signature }) {
  assertPaymentsEnabled();
  // With the organization in the WHERE, an order of another organization is simply "not found".
  const payment = await prisma.payment.findFirst({ where: { razorpayOrderId: orderId, organizationId } });
  if (!payment) throw AppError.notFound("Payment not found");
  if (!razorpay.isCheckoutSignatureValid({ orderId, paymentId, signature })) {
    throw new AppError(400, "INVALID_PAYMENT_SIGNATURE", "The payment could not be verified");
  }
  if (payment.status === "PAID") return; // the webhook was faster, or the request was repeated

  // The signature proves that this payment belongs to this order. Amount and status we ask for.
  const paid = await settle(payment, await razorpay.fetchPayment(paymentId));
  if (!paid) {
    throw new AppError(409, "PAYMENT_NOT_CAPTURED", "Razorpay hasn't confirmed this payment yet. Please check again in a minute");
  }
}

/**
 * Handles one signed webhook event. The event id is saved in the same transaction as its effect:
 * if something fails, neither is saved and Razorpay's next delivery tries again.
 */
export async function handleWebhookEvent({ eventId, type, entity }) {
  const payment = await prisma.payment.findUnique({ where: { razorpayOrderId: entity.order_id } });
  // E.g. another app that uses the same Razorpay account.
  if (!payment || !matches(payment, entity)) return "IGNORED";
  const { organizationId } = payment;

  const outcome = await prisma.$transaction(async (tx) => {
    const { count } = await tx.processedWebhookEvent.createMany({
      data: [{ eventId, eventType: type, organizationId }],
      skipDuplicates: true,
    });
    if (count === 0) return "DUPLICATE";
    if (type === "payment.captured") {
      return (await applyPayment(tx, { orderId: payment.razorpayOrderId, paymentId: entity.id })) ? "APPLIED" : "ALREADY_PAID";
    }
    // payment.failed. The order stays payable, and events can arrive in any order: never touch
    // a payment that is already PAID.
    await tx.payment.updateMany({
      where: { id: payment.id, status: { not: "PAID" } },
      data: { status: "FAILED", failureReason: entity.error_description?.slice(0, 500) ?? null },
    });
    return "FAILED";
  }, TRANSACTION_OPTIONS);

  if (outcome === "APPLIED") await invalidateSubscription(organizationId);
  return outcome;
}

export async function listPayments(organizationId, pagination) {
  const where = { organizationId };
  const [payments, total] = await Promise.all([
    prisma.payment.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...toSkipTake(pagination),
      select: {
        id: true,
        plan: true,
        status: true,
        amountInPaise: true,
        currency: true,
        razorpayPaymentId: true,
        failureReason: true,
        periodStart: true,
        periodEnd: true,
        createdAt: true,
        processedAt: true,
        initiatedBy: { select: { id: true, user: { select: { name: true } } } },
      },
    }),
    prisma.payment.count({ where }),
  ]);
  return { payments, meta: paginationMeta(pagination, total) };
}
