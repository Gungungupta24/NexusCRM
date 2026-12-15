// Mounts every module's router under /api/v1.
import { Router } from "express";
import { requireAuth } from "../middleware/requireAuth.js";
import { requireTenant } from "../middleware/requireTenant.js";
import { authRouter } from "../modules/auth/auth.routes.js";
import { customersRouter } from "../modules/customers/customers.routes.js";
import { healthRouter } from "../modules/health/health.routes.js";
import { invitationsRouter, organizationInvitationsRouter } from "../modules/invitations/invitations.routes.js";
import { leadsRouter } from "../modules/leads/leads.routes.js";
import { membersRouter } from "../modules/members/members.routes.js";
import { organizationRouter, organizationsRouter } from "../modules/organizations/organizations.routes.js";

export const apiRouter = Router();

apiRouter.use("/health", healthRouter);
apiRouter.use("/auth", authRouter);
apiRouter.use("/organizations", organizationsRouter);
// Invite preview/accept: the invitee is not a member yet, so this is outside tenantRouter.
apiRouter.use("/invitations", invitationsRouter);

// ── Tenant-scoped API ──────────────────────────────────────────────────────────
// EVERYTHING under /organizations/:organizationId passes through requireAuth and
// requireTenant first, so no tenant route can be added without membership checks.
const tenantRouter = Router({ mergeParams: true });
apiRouter.use("/organizations/:organizationId", requireAuth, requireTenant, tenantRouter);

tenantRouter.use("/members", membersRouter);
tenantRouter.use("/invitations", organizationInvitationsRouter);
tenantRouter.use("/customers", customersRouter);
tenantRouter.use("/leads", leadsRouter);
tenantRouter.use("/", organizationRouter);
