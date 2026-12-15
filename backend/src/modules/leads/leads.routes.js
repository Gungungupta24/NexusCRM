import { Router } from "express";
import { requireRole } from "../../middleware/requireTenant.js";
import { validate } from "../../middleware/validate.js";
import * as controller from "./leads.controller.js";
import {
  assignLeadSchema,
  createLeadSchema,
  leadParamsSchema as params,
  listLeadsQuerySchema,
  updateLeadSchema,
} from "./leads.schemas.js";

// Mounted at /api/v1/organizations/:organizationId/leads on tenantRouter.
// Employees can list, read, change the status of and convert the leads ASSIGNED to them
// (enforced in the service). Creating, assigning and archiving is admin-only.
export const leadsRouter = Router({ mergeParams: true });
const adminOnly = requireRole("ADMIN");

leadsRouter.get("/", validate({ query: listLeadsQuerySchema }), controller.list);
leadsRouter.post("/", adminOnly, validate({ body: createLeadSchema }), controller.create);
leadsRouter.get("/:leadId", validate({ params }), controller.getOne);
leadsRouter.patch("/:leadId", validate({ params, body: updateLeadSchema }), controller.update);
leadsRouter.post("/:leadId/assign", adminOnly, validate({ params, body: assignLeadSchema }), controller.assign);
leadsRouter.post("/:leadId/allocate", adminOnly, validate({ params }), controller.allocate);
leadsRouter.post("/:leadId/convert", validate({ params }), controller.convert);
leadsRouter.delete("/:leadId", adminOnly, validate({ params }), controller.archive);
