import { z } from "zod";

const name = z.string().trim().min(2, "Name must be at least 2 characters").max(120);
// Empty string from a cleared form field becomes null (no description).
const description = z
  .string()
  .trim()
  .max(1000)
  .transform((value) => (value === "" ? null : value));

export const createOrganizationSchema = z.object({
  name,
  description: description.optional(),
});

// Only these fields can be changed here. Plan and slug are managed elsewhere.
export const updateOrganizationSchema = z
  .object({
    name: name.optional(),
    description: description.nullable().optional(),
    autoAllocationEnabled: z.boolean().optional(), // turning it on requires Pro (checked in the service)
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, "Provide at least one field to update");
