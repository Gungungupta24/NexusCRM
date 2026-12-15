import { Router } from "express";
import { requireRole } from "../../middleware/requireTenant.js";
import { validate } from "../../middleware/validate.js";
import * as controller from "./customers.controller.js";
import {
  createCustomerSchema,
  createNoteSchema,
  customerParamsSchema as params,
  listCustomersQuerySchema,
  listNotesQuerySchema,
  updateCustomerSchema,
} from "./customers.schemas.js";

// Mounted at /api/v1/organizations/:organizationId/customers on tenantRouter.
// Both roles use these routes; the service limits employees to their own customers.
export const customersRouter = Router({ mergeParams: true });

customersRouter.get("/", validate({ query: listCustomersQuerySchema }), controller.list);
customersRouter.post("/", validate({ body: createCustomerSchema }), controller.create);
customersRouter.get("/:customerId", validate({ params }), controller.getOne);
customersRouter.patch("/:customerId", validate({ params, body: updateCustomerSchema }), controller.update);
customersRouter.delete("/:customerId", requireRole("ADMIN"), validate({ params }), controller.archive);
customersRouter.get("/:customerId/notes", validate({ params, query: listNotesQuerySchema }), controller.listNotes);
customersRouter.post("/:customerId/notes", validate({ params, body: createNoteSchema }), controller.addNote);
