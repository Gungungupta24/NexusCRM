import { Router } from "express";
import { requireRole } from "../../middleware/requireTenant.js";
import { validate } from "../../middleware/validate.js";
import * as controller from "./tasks.controller.js";
import { createTaskSchema, listTasksQuerySchema, taskParamsSchema as params, updateTaskSchema } from "./tasks.schemas.js";

// Mounted at /api/v1/organizations/:organizationId/tasks on tenantRouter.
// Employees work with the tasks ASSIGNED to them (enforced in the service); deleting is admin-only.
export const tasksRouter = Router({ mergeParams: true });

tasksRouter.get("/", validate({ query: listTasksQuerySchema }), controller.list);
tasksRouter.post("/", validate({ body: createTaskSchema }), controller.create);
tasksRouter.get("/:taskId", validate({ params }), controller.getOne);
tasksRouter.patch("/:taskId", validate({ params, body: updateTaskSchema }), controller.update);
tasksRouter.delete("/:taskId", requireRole("ADMIN"), validate({ params }), controller.remove);
