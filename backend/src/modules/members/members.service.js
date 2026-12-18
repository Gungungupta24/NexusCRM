// Employee management inside one organization (tenant-scoped).
// Every query filters by the organizationId that requireTenant verified.
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../utils/AppError.js";
import { assertWithinPlanLimit } from "../../utils/planLimits.js";
import { lockOrganizationMembers, TRANSACTION_OPTIONS } from "../../utils/transaction.js";
import { invalidateDashboard } from "../dashboard/dashboard.cache.js";

export const memberSelect = {
  id: true,
  role: true,
  isActive: true,
  joinedAt: true,
  updatedAt: true,
  user: { select: { id: true, name: true, email: true } },
};

const STATUS_FILTER = {
  all: {},
  active: { isActive: true },
  inactive: { isActive: false },
};

export async function listMembers(organizationId, { status }) {
  return prisma.organizationMember.findMany({
    where: { organizationId, ...STATUS_FILTER[status] },
    // Admins first, then by join date (id is UUIDv7, so it breaks ties chronologically).
    orderBy: [{ role: "asc" }, { joinedAt: "asc" }, { id: "asc" }],
    select: memberSelect,
  });
}

// Leads, deals and tasks can only be assigned to active members. Returns the member.
// The composite foreign key already blocks members of other organizations; this check gives
// a clear error and also refuses deactivated members.
export async function assertAssignable(tx, organizationId, memberId) {
  const member = await tx.organizationMember.findFirst({
    where: { id: memberId, organizationId, isActive: true },
    select: { id: true, role: true },
  });
  if (!member) {
    throw new AppError(400, "INVALID_ASSIGNEE", "Choose an active member of this organization");
  }
  return member;
}

/**
 * Activates or deactivates a member. Deactivation is the "soft delete" for people:
 * the row (and everything that references it) stays, but requireTenant rejects them
 * on their very next request.
 *
 * Rules:
 *  - an admin cannot deactivate themselves (prevents accidental lock-out);
 *  - the last active ADMIN cannot be deactivated (somebody must be able to manage the org);
 *  - reactivating somebody needs a free place in the plan.
 */
export async function setMemberActive({ organizationId, actorMemberId, actorUserId, memberId, isActive }) {
  if (memberId === actorMemberId && !isActive) {
    throw new AppError(409, "CANNOT_DEACTIVATE_SELF", "You cannot deactivate your own membership");
  }

  const result = await prisma.$transaction(async (tx) => {
    // See lockOrganizationMembers: makes the "last admin" check race-free.
    await lockOrganizationMembers(tx, organizationId);

    // organizationId in the WHERE: a member id from another organization is simply "not found".
    const member = await tx.organizationMember.findUnique({
      where: { organizationId_id: { organizationId, id: memberId } },
      select: memberSelect,
    });
    if (!member) throw AppError.notFound("Member not found");

    // Idempotent: nothing to change, nothing to audit.
    if (member.isActive === isActive) return member;

    if (isActive) await assertWithinPlanLimit(tx, organizationId, "members");

    if (!isActive && member.role === "ADMIN") {
      const otherActiveAdmins = await tx.organizationMember.count({
        where: { organizationId, role: "ADMIN", isActive: true, id: { not: memberId } },
      });
      if (otherActiveAdmins === 0) {
        throw new AppError(409, "LAST_ADMIN", "An organization must keep at least one active admin");
      }
    }

    const updated = await tx.organizationMember.update({
      where: { organizationId_id: { organizationId, id: memberId } },
      data: { isActive },
      select: memberSelect,
    });

    await tx.auditLog.create({
      data: {
        organizationId,
        userId: actorUserId,
        action: isActive ? "member.activated" : "member.deactivated",
        entityType: "MEMBER",
        entityId: memberId,
        metadata: { memberUserId: member.user.id, role: member.role },
      },
    });

    return updated;
  }, TRANSACTION_OPTIONS);
  await invalidateDashboard(organizationId); // the employee analytics list active members
  return result;
}
