import { z } from "zod";
import { LeadPriority, LeadSource, LeadStatus } from "../../generated/prisma/client.ts";
import { hasChanges, NO_CHANGES_MESSAGE, optionalEmail, optionalPhone, optionalText, paginationQuery, requireEmailOrPhone, searchQuery } from "../../utils/schemas.js";

const name = z.string().trim().min(1, "Name is required").max(150);

const optionalFields = {
  email: optionalEmail,
  phone: optionalPhone,
  companyName: optionalText(150),
  description: optionalText(5000),
};

export const leadParamsSchema = z.object({
  organizationId: z.uuid(),
  leadId: z.uuid("Invalid lead id"),
});

export const listLeadsQuerySchema = z.object({
  ...paginationQuery,
  search: searchQuery,
  status: z.enum(LeadStatus).optional(),
  priority: z.enum(LeadPriority).optional(),
  source: z.enum(LeadSource).optional(),
  assignedMemberId: z.union([z.literal("unassigned"), z.uuid()], "Invalid member id").optional(),
});

// New leads always start as NEW, so `status` is not accepted here.
export const createLeadSchema = z
  .object({
    name,
    ...optionalFields,
    source: z.enum(LeadSource).default("OTHER"),
    priority: z.enum(LeadPriority).default("MEDIUM"),
    assignedMemberId: z.uuid("Invalid member id").nullable().optional(),
  })
  .strict()
  .superRefine(requireEmailOrPhone);

// CONVERTED is excluded: only POST /convert may set it, together with the new customer.
const editableStatus = z.enum(LeadStatus).exclude(["CONVERTED"], "Use the convert action to convert a lead");

export const updateLeadSchema = z
  .object({
    name: name.optional(),
    ...optionalFields,
    source: z.enum(LeadSource).optional(),
    priority: z.enum(LeadPriority).optional(),
    status: editableStatus.optional(),
  })
  .strict()
  .refine(hasChanges, NO_CHANGES_MESSAGE);

// null = unassign. The key is required, so an empty body cannot unassign by accident.
export const assignLeadSchema = z.object({ memberId: z.uuid("Invalid member id").nullable() }).strict();
