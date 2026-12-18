// The only file that talks to Razorpay: four HTTP calls and two signature checks.
// The key secret stays in here and in config/env.js. The browser only ever gets the key id.
import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../../config/env.js";
import { AppError } from "../../utils/AppError.js";

const API_URL = "https://api.razorpay.com/v1";
const TIMEOUT_MS = 10_000;

export const paymentsEnabled = Boolean(env.RAZORPAY_KEY_ID);

async function call(method, path, body) {
  let response;
  let data;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method,
      headers: {
        Authorization: `Basic ${Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString("base64")}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    data = await response.json();
  } catch (error) {
    console.error(`[razorpay] ${method} ${path} failed: ${error.message}`);
    throw new AppError(502, "PAYMENT_PROVIDER_UNAVAILABLE", "Razorpay can't be reached right now. Please try again in a moment");
  }
  if (!response.ok) {
    // Their description helps us, but isn't written for our users.
    console.error(`[razorpay] ${method} ${path} answered ${response.status}: ${data?.error?.description}`);
    throw new AppError(502, "PAYMENT_PROVIDER_ERROR", "Razorpay couldn't process the request. Please try again later");
  }
  return data;
}

export const createOrder = ({ amount, currency, notes }) => call("POST", "/orders", { amount, currency, notes });
export const fetchPayment = (paymentId) => call("GET", `/payments/${encodeURIComponent(paymentId)}`);
export const fetchOrderPayments = async (orderId) => (await call("GET", `/orders/${encodeURIComponent(orderId)}/payments`)).items;
export const capturePayment = ({ id, amount, currency }) =>
  call("POST", `/payments/${encodeURIComponent(id)}/capture`, { amount, currency });

// HMAC = a hash that can only be computed by somebody who knows the secret. timingSafeEqual
// takes equally long for every wrong signature, so its duration gives nothing away.
function matchesHmac(content, secret, signature) {
  const expected = createHmac("sha256", secret).update(content).digest();
  const received = Buffer.from(signature, "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export const isCheckoutSignatureValid = ({ orderId, paymentId, signature }) =>
  matchesHmac(`${orderId}|${paymentId}`, env.RAZORPAY_KEY_SECRET, signature);

export const isWebhookSignatureValid = (rawBody, signature) => matchesHmac(rawBody, env.RAZORPAY_WEBHOOK_SECRET, signature);
