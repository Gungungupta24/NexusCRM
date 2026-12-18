import { Router } from "express";
import { requireRole } from "../../middleware/requireTenant.js";
import { validate } from "../../middleware/validate.js";
import * as controller from "./analytics.controller.js";
import { salesQuerySchema } from "./analytics.schemas.js";

// Mounted at /api/v1/organizations/:organizationId/analytics on tenantRouter.
//   dashboard  every member, every plan (each sees the figures of what they can open)
//   sales      Pro; admins see the organization, employees their own leads and deals
//   employees  Pro, admins only (compares people)
export const analyticsRouter = Router({ mergeParams: true });

analyticsRouter.get("/dashboard", controller.dashboard);
analyticsRouter.get("/sales", validate({ query: salesQuerySchema }), controller.sales);
analyticsRouter.get("/employees", requireRole("ADMIN"), controller.employees);
