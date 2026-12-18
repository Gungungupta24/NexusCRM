// Answers the calls that src/modules/billing/razorpay.js makes, so tests never reach Razorpay.
// It behaves like the documented API: orders, payments of an order, fetch and capture.
import { createHmac, randomBytes } from "node:crypto";

export const razorpay = { orders: new Map(), payments: new Map(), calls: [], down: false };

export function resetRazorpay() {
  razorpay.orders.clear();
  razorpay.payments.clear();
  razorpay.calls.length = 0;
  razorpay.down = false;
}

const newId = (prefix) => `${prefix}_${randomBytes(7).toString("hex")}`;
const answer = (status, body) => new Response(JSON.stringify(body), { status });
const refuse = (description) => answer(400, { error: { code: "BAD_REQUEST_ERROR", description } });

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options = {}) => {
  const { origin, pathname } = new URL(url);
  if (origin !== "https://api.razorpay.com") return realFetch(url, options);
  const method = options.method ?? "GET";
  const body = options.body ? JSON.parse(options.body) : undefined;
  razorpay.calls.push({ method, path: pathname, body });
  if (razorpay.down) throw new TypeError("fetch failed");

  const login = `Basic ${Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString("base64")}`;
  if (options.headers?.Authorization !== login) return answer(401, { error: { description: "Authentication failed" } });

  const [, , resource, id, action] = pathname.split("/");
  if (method === "POST" && resource === "orders") {
    const order = { id: newId("order"), entity: "order", status: "created", ...body };
    razorpay.orders.set(order.id, order);
    return answer(200, order);
  }
  if (resource === "orders" && action === "payments") {
    const items = [...razorpay.payments.values()].filter((payment) => payment.order_id === id);
    return answer(200, { entity: "collection", count: items.length, items });
  }
  const payment = razorpay.payments.get(id);
  if (!payment) return refuse("The id provided does not exist");
  if (action === "capture") {
    if (payment.status !== "authorized") return refuse("The payment has already been either captured or voided.");
    if (body.amount !== payment.amount) return refuse("Capture amount must be equal to the amount authorized.");
    payment.status = "captured";
  }
  return answer(200, payment);
};

// What the customer does in Razorpay Checkout.
export function pay(orderId, overrides = {}) {
  const order = razorpay.orders.get(orderId);
  const payment = { id: newId("pay"), entity: "payment", order_id: orderId, amount: order.amount, currency: order.currency, status: "captured", ...overrides };
  razorpay.payments.set(payment.id, payment);
  return payment;
}

const hmac = (content, secret) => createHmac("sha256", secret).update(content).digest("hex");

// The fields Checkout hands to the browser after a payment.
export const checkoutResult = ({ id, order_id }) => ({
  razorpay_order_id: order_id,
  razorpay_payment_id: id,
  razorpay_signature: hmac(`${order_id}|${id}`, process.env.RAZORPAY_KEY_SECRET),
});

// A signed webhook delivery: { body (text), headers }.
export function webhookDelivery(event, payment, { eventId = newId("evt") } = {}) {
  const body = JSON.stringify({ entity: "event", event, contains: ["payment"], payload: { payment: { entity: payment } } });
  return {
    body,
    headers: {
      "Content-Type": "application/json",
      "X-Razorpay-Signature": hmac(body, process.env.RAZORPAY_WEBHOOK_SECRET),
      "X-Razorpay-Event-Id": eventId,
    },
  };
}
