// POST /api/v1/webhooks/razorpay: Razorpay tells us about payments, server to server.
// Mounted before express.json() in app.js, because the signature covers the raw body.
//
// Any answer other than 2xx makes Razorpay send the event again, for up to 24 hours. So: errors
// for problems that may go away, and 200 for events we simply don't need.
import { createHash } from "node:crypto";
import express, { Router } from "express";
import { z } from "zod";
import { env } from "../../config/env.js";
import { AppError } from "../../utils/AppError.js";
import { handleWebhookEvent } from "./payments.service.js";
import { isWebhookSignatureValid } from "./razorpay.js";

const HANDLED_EVENTS = ["payment.captured", "payment.failed"];

const eventSchema = z.object({
  payload: z.object({
    payment: z.object({
      entity: z.object({
        id: z.string(),
        order_id: z.string(),
        amount: z.number().int(),
        currency: z.string(),
        error_description: z.string().nullish(),
      }),
    }),
  }),
});

async function receive(req, res) {
  if (!env.RAZORPAY_WEBHOOK_SECRET) throw new AppError(503, "WEBHOOK_NOT_CONFIGURED", "The webhook is not set up");
  // Without a JSON content type, express.raw() doesn't read the body.
  if (!Buffer.isBuffer(req.body) || !isWebhookSignatureValid(req.body, req.get("x-razorpay-signature") ?? "")) {
    throw new AppError(400, "INVALID_WEBHOOK_SIGNATURE", "Invalid webhook signature");
  }

  // Only now is it safe to look at the content.
  const body = JSON.parse(req.body.toString("utf8"));
  const event = HANDLED_EVENTS.includes(body.event) ? eventSchema.safeParse(body) : null;
  let outcome = "IGNORED"; // other events, and payments without an order
  if (event?.success) {
    const eventId = req.get("x-razorpay-event-id") ?? createHash("sha256").update(req.body).digest("hex");
    outcome = await handleWebhookEvent({ eventId, type: body.event, entity: event.data.payload.payment.entity });
  }
  console.log(`[webhook] razorpay ${body.event}: ${outcome}`);
  res.json({ success: true, data: { outcome } });
}

export const razorpayWebhookRouter = Router();
razorpayWebhookRouter.post("/", express.raw({ type: "application/json", limit: "100kb" }), receive);
