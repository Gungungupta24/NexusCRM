import { Router } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { paginationQuery } from "../../utils/schemas.js";
import * as controller from "./notifications.controller.js";

const params = z.object({ organizationId: z.uuid(), notificationId: z.uuid("Invalid notification id") });

// Mounted at /api/v1/organizations/:organizationId/notifications on tenantRouter.
export const notificationsRouter = Router({ mergeParams: true });

notificationsRouter.get("/", validate({ query: z.object(paginationQuery) }), controller.list);
notificationsRouter.patch("/read-all", controller.markAllRead);
notificationsRouter.patch("/:notificationId/read", validate({ params }), controller.markRead);
