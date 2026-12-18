import * as payments from "./payments.service.js";
import { getOverview } from "./subscription.service.js";

export async function showSubscription(req, res) {
  res.json({ success: true, data: await getOverview(req.tenant.organizationId) });
}

export async function listPayments(req, res) {
  const { payments: rows, meta } = await payments.listPayments(req.tenant.organizationId, req.validated.query);
  res.json({ success: true, data: { payments: rows }, meta });
}

export async function createOrder(req, res) {
  const { organizationId, memberId } = req.tenant;
  res.status(201).json({ success: true, data: await payments.createPaymentOrder({ organizationId, memberId }) });
}

export async function verify(req, res) {
  const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.validated.body;
  const { organizationId } = req.tenant;
  await payments.verifyPayment({ organizationId, orderId, paymentId, signature });
  res.json({ success: true, data: await getOverview(organizationId) });
}
