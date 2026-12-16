import { z } from "zod";
import { TaskStatus } from "../../generated/prisma/client.ts";
import { hasChanges, NO_CHANGES_MESSAGE, optionalText, paginationQuery, searchQuery } from "../../utils/schemas.js";

const title = z.string().trim().min(1, "Title is required").max(200);

// A moment in time, with its offset ("2026-12-31T09:00:00Z" or "...+05:30"). Without an offset
// the server would have to guess the user's time zone.
const moment = z.iso
  .datetime({ offset: true, error: "Enter a valid date and time" })
  .transform((value) => new Date(value))
  .refine((date) => date.getUTCFullYear() >= 2000 && date.getUTCFullYear() <= 2100, "Enter a date between 2000 and 2100");

const YEAR_MS = 366 * 24 * 60 * 60 * 1000;
const reminderAt = moment
  .refine((date) => date > new Date(), "The reminder must be in the future")
  .refine((date) => date.getTime() < Date.now() + YEAR_MS, "The reminder can be at most one year ahead")
  .nullable() // null = no reminder
  .optional();

const id = (message) => z.uuid(message).optional();

export const taskParamsSchema = z.object({
  organizationId: z.uuid(),
  taskId: z.uuid("Invalid task id"),
});

export const listTasksQuerySchema = z.object({
  ...paginationQuery,
  search: searchQuery,
  // OPEN = pending or in progress. OVERDUE = open and past the due date.
  status: z.enum([...Object.keys(TaskStatus), "OPEN", "OVERDUE"]).optional(),
  assignedMemberId: id("Invalid member id"),
  customerId: id("Invalid customer id"),
  leadId: id("Invalid lead id"),
});

// New tasks always start as PENDING, so `status` is not accepted here.
export const createTaskSchema = z
  .object({
    title,
    description: optionalText(5000),
    dueDate: moment,
    reminderAt,
    customerId: id("Invalid customer id"),
    leadId: id("Invalid lead id"),
    assignedMemberId: id("Invalid member id"),
  })
  .strict()
  .refine((value) => !(value.customerId && value.leadId), "Link a task to a customer or a lead, not both");

// A task keeps its customer or lead.
export const updateTaskSchema = z
  .object({
    title: title.optional(),
    description: optionalText(5000),
    dueDate: moment.optional(),
    reminderAt,
    status: z.enum(TaskStatus).optional(),
    assignedMemberId: id("Invalid member id"),
  })
  .strict()
  .refine(hasChanges, NO_CHANGES_MESSAGE);
