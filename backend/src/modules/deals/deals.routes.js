import { Router } from "express";
import { requireRole } from "../../middleware/requireTenant.js";
import { validate } from "../../middleware/validate.js";
import * as controller from "./deals.controller.js";
import {
  boardQuerySchema,
  createDealSchema,
  dealParamsSchema as params,
  listActivityQuerySchema,
  listDealsQuerySchema,
  moveDealSchema,
  updateDealSchema,
} from "./deals.schemas.js";

// Mounted at /api/v1/organizations/:organizationId/deals on tenantRouter.
// Employees work with the deals ASSIGNED to them (enforced in the service); deleting is admin-only.
export const dealsRouter = Router({ mergeParams: true });

dealsRouter.get("/", validate({ query: listDealsQuerySchema }), controller.list);
dealsRouter.post("/", validate({ body: createDealSchema }), controller.create);
dealsRouter.get("/board", validate({ query: boardQuerySchema }), controller.board); // before "/:dealId"
dealsRouter.get("/:dealId", validate({ params }), controller.getOne);
dealsRouter.patch("/:dealId", validate({ params, body: updateDealSchema }), controller.update);
dealsRouter.patch("/:dealId/stage", validate({ params, body: moveDealSchema }), controller.move);
dealsRouter.delete("/:dealId", requireRole("ADMIN"), validate({ params }), controller.remove);
dealsRouter.get("/:dealId/activity", validate({ params, query: listActivityQuerySchema }), controller.listActivity);
