import { z } from "zod";
import { DealStage, Prisma } from "../../generated/prisma/client.ts";
import { hasChanges, NO_CHANGES_MESSAGE, optionalText, paginationQuery, searchQuery } from "../../utils/schemas.js";

const title = z.string().trim().min(1, "Title is required").max(200);

// Money arrives as TEXT: a JSON number is a float, and floats can't hold every amount exactly.
// 12 digits before the point is what Decimal(14,2) can store.
const amount = z
  .string("Send the amount as text, for example \"45000.00\"")
  .trim()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, "Enter an amount like 45000 or 45000.50")
  .transform((value) => new Prisma.Decimal(value).toFixed(2));

// A calendar day without a time, "YYYY-MM-DD". "" (an emptied form field) means "no date".
const closingDate = z
  .union([z.literal(""), z.iso.date("Enter a valid date")], "Enter a valid date")
  .refine((value) => value === "" || (value >= "2000-01-01" && value <= "2100-12-31"), "Enter a date between 2000 and 2100")
  .transform((value) => value || null)
  .nullable()
  .optional();

const assignedMemberId = z.uuid("Invalid member id").optional();

export const dealParamsSchema = z.object({
  organizationId: z.uuid(),
  dealId: z.uuid("Invalid deal id"),
});

const filters = { search: searchQuery, assignedMemberId };

export const boardQuerySchema = z.object(filters);

export const listDealsQuerySchema = z.object({
  ...paginationQuery,
  ...filters,
  stage: z.enum(DealStage).optional(),
  customerId: z.uuid("Invalid customer id").optional(),
});

// New deals always start in NEW, so `stage` is not accepted here.
export const createDealSchema = z
  .object({
    title,
    customerId: z.uuid("Choose a customer"),
    description: optionalText(5000),
    amount: amount.default("0.00"),
    expectedClosingDate: closingDate,
    assignedMemberId,
  })
  .strict();

// The stage has its own endpoint, and a deal keeps its customer.
export const updateDealSchema = z
  .object({
    title: title.optional(),
    description: optionalText(5000),
    amount: amount.optional(),
    expectedClosingDate: closingDate,
    assignedMemberId,
  })
  .strict()
  .refine(hasChanges, NO_CHANGES_MESSAGE);

export const moveDealSchema = z.object({ stage: z.enum(DealStage) }).strict();

export const listActivityQuerySchema = z.object(paginationQuery);
