import { Router } from "express";
import { invitationRateLimit } from "../../middleware/rateLimit.js";
import { requireAuth } from "../../middleware/requireAuth.js";
import { requireRole } from "../../middleware/requireTenant.js";
import { validate } from "../../middleware/validate.js";
import { accept, create, list, preview, revoke } from "./invitations.controller.js";
import { createInvitationSchema, invitationParamsSchema, tokenParamsSchema } from "./invitations.schemas.js";

// Admin side: mounted at /api/v1/organizations/:organizationId/invitations on tenantRouter.
export const organizationInvitationsRouter = Router({ mergeParams: true });

organizationInvitationsRouter.use(requireRole("ADMIN"));
organizationInvitationsRouter.post("/", validate({ body: createInvitationSchema }), create);
organizationInvitationsRouter.get("/", list);
organizationInvitationsRouter.post("/:invitationId/revoke", validate({ params: invitationParamsSchema }), revoke);

// Invitee side: mounted at /api/v1/invitations. The invitee is not a member yet, so these
// routes are NOT tenant-scoped; the token itself identifies the invitation.
export const invitationsRouter = Router();
invitationsRouter.use(invitationRateLimit);

invitationsRouter.get("/:token", validate({ params: tokenParamsSchema }), preview);
invitationsRouter.post("/:token/accept", requireAuth, validate({ params: tokenParamsSchema }), accept);
