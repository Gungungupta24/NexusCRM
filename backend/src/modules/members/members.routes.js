import { Router } from "express";
import { requireRole } from "../../middleware/requireTenant.js";
import { validate } from "../../middleware/validate.js";
import { list, update } from "./members.controller.js";
import { listMembersQuerySchema, memberParamsSchema, updateMemberSchema } from "./members.schemas.js";

// Mounted at /api/v1/organizations/:organizationId/members on tenantRouter
// (requireAuth + requireTenant already ran). Employee management is admin-only.
export const membersRouter = Router({ mergeParams: true });

membersRouter.use(requireRole("ADMIN"));

membersRouter.get("/", validate({ query: listMembersQuerySchema }), list);
membersRouter.patch("/:memberId", validate({ params: memberParamsSchema, body: updateMemberSchema }), update);
