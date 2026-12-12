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

// Only these fields can be changed here. Plan, slug and auto-allocation are managed
// elsewhere (subscription on Day 8, auto-allocation settings on Day 5).
export const updateOrganizationSchema = z
  .object({
    name: name.optional(),
    description: description.nullable().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, "Provide at least one field to update");
