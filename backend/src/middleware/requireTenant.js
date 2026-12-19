// Tenant verification: "may this user act inside THIS organization?"
//
// The organizationId in the URL is only a request. We never trust it until we have
// found an ACTIVE membership row for (organizationId, current user) in the database.
// The role also comes from that row, never from the JWT or the client, so a role change
// or deactivation takes effect on the very next request.
//
// On success it attaches:
//   req.tenant = { organizationId, memberId, role, organization: { id, name, slug } }
// Every tenant-scoped service must use req.tenant.organizationId in its queries.
import { z } from "zod";
import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/AppError.js";
import { sessionEnded } from "./requireAuth.js";

const organizationIdSchema = z.uuid();

export async function requireTenant(req, _res, next) {
  const parsedId = organizationIdSchema.safeParse(req.params.organizationId);
  // 404, not 400/403: we do not reveal whether an organization exists to non-members.
  if (!parsedId.success) throw AppError.notFound("Organization not found");
  const organizationId = parsedId.data;

  const membership = await prisma.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId, userId: req.auth.userId } },
    select: {
      id: true,
      role: true,
      isActive: true,
      organization: { select: { id: true, name: true, slug: true } },
      // Checked here instead of in a separate query (see requireAuth.js).
      user: { select: { tokenVersion: true } },
    },
  });

  if (!membership) throw AppError.notFound("Organization not found");
  if (membership.user.tokenVersion !== req.auth.tokenVersion) throw sessionEnded();
  if (!membership.isActive) {
    throw new AppError(403, "MEMBERSHIP_INACTIVE", "Your membership in this organization has been deactivated");
  }

  req.tenant = {
    organizationId,
    memberId: membership.id,
    role: membership.role,
    organization: membership.organization,
  };
  next();
}

// Role-based access control. Use AFTER requireTenant:
//   router.patch("/", requireRole("ADMIN"), handler)
export function requireRole(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.tenant) return next(new Error("requireRole used without requireTenant"));
    if (!allowedRoles.includes(req.tenant.role)) return next(AppError.forbidden());
    next();
  };
}
