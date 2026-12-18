// Builds the Express application (without starting it), so tests can import it
// and send requests with Supertest without opening a real port.
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { env } from "./config/env.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { notFound } from "./middleware/notFound.js";
import { originCheck } from "./middleware/originCheck.js";
import { createProxyGate } from "./middleware/proxyGate.js";
import { razorpayWebhookRouter } from "./modules/billing/webhook.routes.js";
import { apiRouter } from "./routes/index.js";

export function createApp() {
  const app = express();

  app.disable("x-powered-by");

  // Decides what req.ip is (used by rate limiting). See TRUST_PROXY_HOPS in config/env.js.
  app.set("trust proxy", env.TRUST_PROXY_HOPS);

  // Security headers (CSP, no-sniff, frame protection, ...).
  app.use(helmet());

  // Only our own frontend origins may call the API from a browser.
  // `credentials: true` is needed because auth will use an HttpOnly cookie (Day 2).
  app.use(
    cors({
      origin: env.CORS_ORIGINS,
      credentials: true,
    }),
  );

  // BEFORE the JSON parser: the webhook signature covers the raw bytes of the body, and
  // parsing would lose them. It also needs no cookie and no origin check, because the
  // signature proves who is calling.
  app.use("/api/v1/webhooks/razorpay", razorpayWebhookRouter);

  // Production: only requests that came through the Vercel frontend (see proxyGate.js).
  app.use(createProxyGate(env.PROXY_SECRET));

  // TEMPORARY (DEBUG_FORWARDING): which forwarding headers arrive here, to choose the one that
  // carries the visitor's real IP. Shows the caller only their own request's headers.
  if (env.DEBUG_FORWARDING) {
    const FORWARDING_HEADERS = ["x-forwarded-for", "x-real-ip", "x-vercel-forwarded-for", "x-vercel-ip-country", "cf-connecting-ip", "true-client-ip", "forwarded"];
    app.get("/api/v1/debug/forwarding", (req, res) => {
      const headers = Object.fromEntries(FORWARDING_HEADERS.map((name) => [name, req.get(name) ?? null]));
      res.json({ success: true, data: { reqIp: req.ip, headers } });
    });
  }

  app.use(express.json({ limit: "100kb" }));

  // Reads the HttpOnly session cookie into req.cookies.
  app.use(cookieParser());

  // CSRF defence: rejects state-changing requests from foreign origins.
  app.use(originCheck);

  app.use("/api/v1", apiRouter);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
