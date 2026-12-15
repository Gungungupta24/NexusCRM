import { Router } from "express";
import { show } from "./dashboard.controller.js";

// Mounted at /api/v1/organizations/:organizationId/dashboard on tenantRouter.
export const dashboardRouter = Router({ mergeParams: true });

dashboardRouter.get("/", show);
