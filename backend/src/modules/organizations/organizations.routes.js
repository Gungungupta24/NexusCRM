import { Router } from "express";
import { requireAuth } from "../../middleware/requireAuth.js";
import { requireRole } from "../../middleware/requireTenant.js";
import { validate } from "../../middleware/validate.js";
import { create, getOne, list, update } from "./organizations.controller.js";
import { createOrganizationSchema, updateOrganizationSchema } from "./organizations.schemas.js";

// Collection routes: /api/v1/organizations (no tenant yet: the user is not "inside" one).
export const organizationsRouter = Router();

organizationsRouter.post("/", requireAuth, validate({ body: createOrganizationSchema }), create);
organizationsRouter.get("/", requireAuth, list);

// Routes for ONE organization: mounted at /api/v1/organizations/:organizationId behind
// requireAuth + requireTenant (see src/routes/index.js).
export const organizationRouter = Router({ mergeParams: true });

organizationRouter.get("/", getOne);
organizationRouter.patch("/", requireRole("ADMIN"), validate({ body: updateOrganizationSchema }), update);
