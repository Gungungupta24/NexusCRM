// Mounts every module's router under /api/v1.
import { Router } from "express";
import { apiRateLimit } from "../middleware/rateLimit.js";
import { requireSessionToken } from "../middleware/requireAuth.js";
import { requireTenant } from "../middleware/requireTenant.js";
import { authRouter } from "../modules/auth/auth.routes.js";
import { paymentsRouter, subscriptionRouter } from "../modules/billing/billing.routes.js";
import { analyticsRouter } from "../modules/analytics/analytics.routes.js";
import { customersRouter } from "../modules/customers/customers.routes.js";
import { dealsRouter } from "../modules/deals/deals.routes.js";
import { healthRouter } from "../modules/health/health.routes.js";
import { invitationsRouter, organizationInvitationsRouter } from "../modules/invitations/invitations.routes.js";
import { leadsRouter } from "../modules/leads/leads.routes.js";
import { membersRouter } from "../modules/members/members.routes.js";
import { notificationsRouter } from "../modules/notifications/notifications.routes.js";
import { organizationRouter, organizationsRouter } from "../modules/organizations/organizations.routes.js";
import { tasksRouter } from "../modules/tasks/tasks.routes.js";

export const apiRouter = Router();

// Not rate limited: hosting platforms poll it.
apiRouter.use("/health", healthRouter);
// Login, registration and invitations have their own, stricter limits inside their routers.
apiRouter.use("/auth", authRouter);
// Invite preview/accept: the invitee is not a member yet, so this is outside tenantRouter.
apiRouter.use("/invitations", invitationsRouter);

// The general limit for everything below.
apiRouter.use(apiRateLimit);
apiRouter.use("/organizations", organizationsRouter);

// ── Tenant-scoped API ──────────────────────────────────────────────────────────
// EVERYTHING under /organizations/:organizationId passes through requireSessionToken and
// requireTenant first (requireTenant also checks the session's tokenVersion), so no tenant route can be added without membership checks.
// Exported for tests/integration/security.test.js, which checks every route mounted here.
export const tenantRouter = Router({ mergeParams: true });
apiRouter.use("/organizations/:organizationId", requireSessionToken, requireTenant, tenantRouter);

tenantRouter.use("/analytics", analyticsRouter);
tenantRouter.use("/members", membersRouter);
tenantRouter.use("/invitations", organizationInvitationsRouter);
tenantRouter.use("/customers", customersRouter);
tenantRouter.use("/leads", leadsRouter);
tenantRouter.use("/deals", dealsRouter);
tenantRouter.use("/tasks", tasksRouter);
tenantRouter.use("/notifications", notificationsRouter);
tenantRouter.use("/subscription", subscriptionRouter);
tenantRouter.use("/payments", paymentsRouter);
tenantRouter.use("/", organizationRouter);
