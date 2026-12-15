import { randomBytes } from "node:crypto";
import { Prisma } from "../../generated/prisma/client.ts";
import { hasProAccess } from "../../config/plans.js";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../utils/AppError.js";
import { TRANSACTION_OPTIONS } from "../../utils/transaction.js";

const organizationSelect = {
  id: true,
  name: true,
  slug: true,
  description: true,
  autoAllocationEnabled: true,
  createdAt: true,
  updatedAt: true,
  subscription: { select: { plan: true, status: true, startsAt: true, expiresAt: true } },
};

// "Acme Digital, Inc." -> "acme-digital-inc"
function slugify(name) {
  const slug = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "") // strip accents
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return slug || "org";
}

const MAX_SLUG_ATTEMPTS = 5;


/**
 * Creates an organization, makes the creator its ADMIN, and gives it a FREE subscription.
 *
 * All three rows are written in ONE transaction: either everything exists afterwards or
 * nothing does. Without it, a crash between steps could leave an organization with no
 * admin (nobody could ever manage it) or with no subscription (plan checks would break).
 */
export async function createOrganization(userId, { name, description }) {
  const baseSlug = slugify(name);

  for (let attempt = 0; attempt < MAX_SLUG_ATTEMPTS; attempt += 1) {
    // First try the clean slug; on collision, add a short random suffix.
    const slug = attempt === 0 ? baseSlug : `${baseSlug}-${randomBytes(3).toString("hex")}`;

    try {
      return await prisma.$transaction(async (tx) => {
        const organization = await tx.organization.create({
          data: { name, slug, description: description ?? null, createdById: userId },
          select: { id: true },
        });

        const admin = await tx.organizationMember.create({
          data: { organizationId: organization.id, userId, role: "ADMIN" },
          select: { id: true },
        });

        await tx.subscription.create({
          data: { organizationId: organization.id, plan: "FREE", status: "ACTIVE", expiresAt: null },
        });

        await tx.auditLog.create({
          data: {
            organizationId: organization.id,
            userId,
            action: "organization.created",
            entityType: "ORGANIZATION",
            entityId: organization.id,
            metadata: { adminMemberId: admin.id },
          },
        });

        const created = await tx.organization.findUniqueOrThrow({
          where: { id: organization.id },
          select: organizationSelect,
        });
        return { ...created, membership: { memberId: admin.id, role: "ADMIN" } };
      }, TRANSACTION_OPTIONS);
    } catch (error) {
      // P2002 = unique violation. In this transaction only the slug can collide
      // (every other unique value belongs to the brand-new organization), so retry.
      const isSlugCollision = error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
      if (!isSlugCollision || attempt === MAX_SLUG_ATTEMPTS - 1) throw error;
    }
  }
}

// Organizations the user can enter: ACTIVE memberships only.
export async function listUserOrganizations(userId) {
  const memberships = await prisma.organizationMember.findMany({
    where: { userId, isActive: true },
    orderBy: { joinedAt: "asc" },
    select: { id: true, role: true, organization: { select: organizationSelect } },
  });

  return memberships.map(({ id, role, organization }) => ({
    ...organization,
    membership: { memberId: id, role },
  }));
}

// `organizationId` here has already been verified by requireTenant.
export async function getOrganization(organizationId) {
  const [organization, activeMemberCount] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: organizationSelect }),
    prisma.organizationMember.count({ where: { organizationId, isActive: true } }),
  ]);
  return { ...organization, activeMemberCount };
}

export async function updateOrganization(organizationId, userId, changes) {
  return prisma.$transaction(async (tx) => {
    if (changes.autoAllocationEnabled) {
      const subscription = await tx.subscription.findUnique({ where: { organizationId }, select: { plan: true, expiresAt: true } });
      if (!hasProAccess(subscription)) {
        throw new AppError(403, "PRO_REQUIRED", "Automatic lead assignment requires the Pro plan");
      }
    }
    const updated = await tx.organization.update({
      where: { id: organizationId },
      data: changes,
      select: organizationSelect,
    });
    await tx.auditLog.create({
      data: {
        organizationId,
        userId,
        action: "organization.updated",
        entityType: "ORGANIZATION",
        entityId: organizationId,
        metadata: { changedFields: Object.keys(changes) },
      },
    });
    return updated;
  }, TRANSACTION_OPTIONS);
}
