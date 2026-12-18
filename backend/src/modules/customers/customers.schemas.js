import { z } from "zod";
import { CustomerStatus } from "../../generated/prisma/client.ts";
import { hasChanges, NO_CHANGES_MESSAGE, optionalEmail, optionalPhone, optionalText, paginationQuery, requireEmailOrPhone, searchQuery } from "../../utils/schemas.js";

const name = z.string().trim().min(1, "Name is required").max(150);

const contactFields = {
  email: optionalEmail,
  phone: optionalPhone,
  companyName: optionalText(150),
  address: optionalText(500),
  notes: optionalText(5000),
};

export const customerParamsSchema = z.object({
  organizationId: z.uuid(),
  customerId: z.uuid("Invalid customer id"),
});

export const listCustomersQuerySchema = z.object({
  ...paginationQuery,
  search: searchQuery,
  status: z.enum(CustomerStatus).optional(),
});

export const createCustomerSchema = z
  .object({ name, ...contactFields, status: z.enum(CustomerStatus).default("ACTIVE") })
  .strict()
  .superRefine(requireEmailOrPhone);

// No defaults here: a default would silently overwrite a field the client did not send.
export const updateCustomerSchema = z
  .object({ name: name.optional(), ...contactFields, status: z.enum(CustomerStatus).optional() })
  .strict()
  .refine(hasChanges, NO_CHANGES_MESSAGE);

export const listNotesQuerySchema = z.object(paginationQuery);

export const createNoteSchema = z.object({ body: z.string().trim().min(1, "Write a note first").max(5000) }).strict();
