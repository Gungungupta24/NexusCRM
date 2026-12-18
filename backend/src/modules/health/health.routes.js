import { Router } from "express";
import { getHealth } from "./health.controller.js";

export const healthRouter = Router();

healthRouter.get("/", getHealth);

// Liveness only: answers without touching PostgreSQL or Redis. For the hosting platform's
// frequent health checks, which would otherwise keep the (billed-by-active-time) database awake.
healthRouter.get("/live", (_req, res) => res.json({ success: true, data: { status: "ok" } }));
