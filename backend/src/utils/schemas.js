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

// Phone numbers as people type them: digits, spaces, "+" only at the start, "-", "(", ")", ".".
// 7 to 15 digits (15 is the international E.164 maximum). Stored as typed.
export const isPhoneNumber = (value) => {
  if (!/^\+?[\d\s().-]+$/.test(value)) return false;
  const digits = value.replace(/\D/g, "").length;
  return digits >= 7 && digits <= 15;
};

export const optionalPhone = z
  .string()
  .trim()
  .max(30)
  .refine((value) => value === "" || isPhoneNumber(value), "Enter a valid phone number")
  .transform((value) => value || null)
  .nullable()
  .optional();

// For create schemas of customers and leads: at least one way to reach the person.
// (PATCH is checked in the service, against the record after the change.)
export const CONTACT_REQUIRED_MESSAGE = "Add an email or a phone number";
export const requireEmailOrPhone = (value, ctx) => {
  if (value.email || value.phone) return;
  for (const path of ["email", "phone"]) ctx.addIssue({ code: "custom", path: [path], message: CONTACT_REQUIRED_MESSAGE });
};

// Query strings are always text, hence z.coerce for numbers.
export const paginationQuery = {
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

export const searchQuery = z.string().trim().max(100).optional();

export const hasChanges = (value) => Object.keys(value).length > 0;
export const NO_CHANGES_MESSAGE = "Provide at least one field to update";
