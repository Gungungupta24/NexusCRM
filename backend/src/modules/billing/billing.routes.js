import { Router } from "express";
import { z } from "zod";
import { paymentOrderRateLimit } from "../../middleware/rateLimit.js";
import { requireRole } from "../../middleware/requireTenant.js";
import { validate } from "../../middleware/validate.js";
import { paginationQuery } from "../../utils/schemas.js";
import * as controller from "./billing.controller.js";

// The three fields Razorpay Checkout gives to the browser, under their original names.
const verifySchema = z.object({
  razorpay_order_id: z.string().regex(/^order_\w{1,58}$/),
  razorpay_payment_id: z.string().regex(/^pay_\w{1,60}$/),
  razorpay_signature: z.string().regex(/^[0-9a-f]{64}$/),
});

// Both are mounted on tenantRouter. Billing is the admins' business.
export const subscriptionRouter = Router({ mergeParams: true });
subscriptionRouter.use(requireRole("ADMIN"));
subscriptionRouter.get("/", controller.showSubscription);

export const paymentsRouter = Router({ mergeParams: true });
paymentsRouter.use(requireRole("ADMIN"));
paymentsRouter.get("/", validate({ query: z.object(paginationQuery) }), controller.listPayments);
paymentsRouter.post("/create-order", paymentOrderRateLimit, controller.createOrder);
paymentsRouter.post("/verify", validate({ body: verifySchema }), controller.verify);
