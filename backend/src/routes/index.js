// Mounts every module's router under /api/v1.
import { Router } from "express";
import { requireAuth } from "../middleware/requireAuth.js";
import { requireTenant } from "../middleware/requireTenant.js";
import { authRouter } from "../modules/auth/auth.routes.js";
import { healthRouter } from "../modules/health/health.routes.js";
import { organizationRouter, organizationsRouter } from "../modules/organizations/organizations.routes.js";

export const apiRouter = Router();

apiRouter.use("/health", healthRouter);
apiRouter.use("/auth", authRouter);
apiRouter.use("/organizations", organizationsRouter);

// ── Tenant-scoped API ──────────────────────────────────────────────────────────
// EVERYTHING under /organizations/:organizationId passes through requireAuth and
// requireTenant first, so no tenant route can be added without membership checks.
const tenantRouter = Router({ mergeParams: true });
apiRouter.use("/organizations/:organizationId", requireAuth, requireTenant, tenantRouter);

tenantRouter.use("/", organizationRouter);
// Day 3+: tenantRouter.use("/members", membersRouter), "/customers", "/leads", ...
