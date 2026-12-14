import { z } from "zod";

export const memberParamsSchema = z.object({
  organizationId: z.uuid(),
  memberId: z.uuid("Invalid member id"),
});

export const listMembersQuerySchema = z.object({
  status: z.enum(["all", "active", "inactive"]).default("all"),
});

// Only activation is managed here. Role changes are intentionally not part of this API yet.
export const updateMemberSchema = z
  .object({
    isActive: z.boolean(),
  })
  .strict();
