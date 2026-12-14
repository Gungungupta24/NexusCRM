import { z } from "zod";
import { emailSchema } from "../auth/auth.schemas.js";

// 32 random bytes encoded as base64url = exactly 43 characters.
export const INVITE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export const createInvitationSchema = z
  .object({
    email: emailSchema,
    role: z.enum(["ADMIN", "EMPLOYEE"]).default("EMPLOYEE"),
  })
  .strict();

export const invitationParamsSchema = z.object({
  organizationId: z.uuid(),
  invitationId: z.uuid("Invalid invitation id"),
});

// A malformed token can never match, so it is reported exactly like an unknown one (404),
// see the service. The schema only trims surrounding whitespace from copy-pasted links.
export const tokenParamsSchema = z.object({
  token: z.string().trim(),
});
