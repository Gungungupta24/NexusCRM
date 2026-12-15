// Zod building blocks shared by the CRM modules.
import { z } from "zod";

// Optional text columns: "" (an emptied form field) is stored as NULL, so "no value" has
// exactly one representation in the database. A missing key means "don't change" in a PATCH.
export const optionalText = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => value || null)
    .nullable()
    .optional();

const emailSchema = z.email();

export const optionalEmail = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .refine((value) => value === "" || emailSchema.safeParse(value).success, "Enter a valid email address")
  .transform((value) => value || null)
  .nullable()
  .optional();

// Query strings are always text, hence z.coerce for numbers.
export const paginationQuery = {
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

export const searchQuery = z.string().trim().max(100).optional();

export const hasChanges = (value) => Object.keys(value).length > 0;
export const NO_CHANGES_MESSAGE = "Provide at least one field to update";
