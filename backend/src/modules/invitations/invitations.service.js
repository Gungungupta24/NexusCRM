// Employee onboarding with single-use invite links.
//
// Flow:
//   1. An ADMIN creates an invitation for an email address. The server generates a random
//      token, stores ONLY its SHA-256 hash, and returns the plain token once.
//   2. The admin copies the link (/invite/<token>) and shares it (no email service needed).
//   3. Anyone holding the link can preview it (organization name, invited email, role).
//   4. The invited person logs in or registers WITH THE INVITED EMAIL and accepts. The
//      acceptance creates their OrganizationMember row and marks the invitation used.
//
// Why hash the token? It works like a password: if the database leaked, stored hashes could
// not be turned back into working links. SHA-256 (not bcrypt) is enough because the token is
// 256 bits of randomness, so it cannot be guessed or brute-forced, and a fast hash allows an
// indexed lookup by hash.
import { createHash, randomBytes } from "node:crypto";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../utils/AppError.js";
import { assertWithinPlanLimit } from "../../utils/planLimits.js";
import { lockOrganizationMembers, TRANSACTION_OPTIONS } from "../../utils/transaction.js";
import { INVITE_TOKEN_PATTERN } from "./invitations.schemas.js";
import { invalidateDashboard } from "../dashboard/dashboard.cache.js";

export const INVITATION_TTL_HOURS = 48;

const invitationSelect = {
  id: true,
  email: true,
  role: true,
  expiresAt: true,
  createdAt: true,
  invitedBy: { select: { id: true, user: { select: { name: true } } } },
};

function hashToken(token) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function generateToken() {
  return randomBytes(32).toString("base64url");
}

// "Pending" = can still be accepted.
function pendingWhere(now = new Date()) {
  return { acceptedAt: null, revokedAt: null, expiresAt: { gt: now } };
}

// Why an invitation cannot be used (or null when it can). Checked in this order so that a
// used link says "used" even after its 48h have passed.
function unusableReason(invitation, now = new Date()) {
  if (invitation.acceptedAt) return new AppError(410, "INVITATION_USED", "This invitation has already been used");
  if (invitation.revokedAt) return new AppError(410, "INVITATION_REVOKED", "This invitation has been revoked");
  if (invitation.expiresAt <= now) return new AppError(410, "INVITATION_EXPIRED", "This invitation has expired");
  return null;
}

const invitationNotFound = () => new AppError(404, "INVITATION_NOT_FOUND", "Invitation not found");

// ── Admin side (tenant-scoped) ──────────────────────────────────────────────────

/**
 * Creates an invitation and returns { invitation, token }. The token is NOT stored and can
 * never be retrieved again; if the admin loses it, they simply create a new invitation.
 * Creating a new invitation revokes any still-pending one for the same email, so each person
 * has at most one working link at a time.
 */
export async function createInvitation({ organizationId, actorMemberId, actorUserId, email, role }) {
  const token = generateToken();
  const expiresAt = new Date(Date.now() + INVITATION_TTL_HOURS * 60 * 60 * 1000);

  const invitation = await prisma.$transaction(async (tx) => {
    // Same lock as member activation/acceptance: "is this person already a member?" must not
    // race with an acceptance happening at the same moment.
    await lockOrganizationMembers(tx, organizationId);

    const existingMember = await tx.organizationMember.findFirst({
      where: { organizationId, user: { email } },
      select: { isActive: true },
    });
    if (existingMember?.isActive) {
      throw new AppError(409, "ALREADY_MEMBER", "This person is already a member of the organization");
    }
    if (existingMember) {
      throw new AppError(
        409,
        "MEMBER_DEACTIVATED",
        "This person is a deactivated member. Reactivate them from the employee list instead",
      );
    }

    // Tells the admin now. The check that counts is the one in acceptInvitation: several
    // invitations can be open at the same time.
    await assertWithinPlanLimit(tx, organizationId, "members");

    const { count: revokedCount } = await tx.invitation.updateMany({
      where: { organizationId, email, ...pendingWhere() },
      data: { revokedAt: new Date() },
    });

    const created = await tx.invitation.create({
      data: {
        organizationId,
        email,
        role,
        tokenHash: hashToken(token),
        expiresAt,
        invitedByMemberId: actorMemberId,
      },
      select: invitationSelect,
    });

    await tx.auditLog.create({
      data: {
        organizationId,
        userId: actorUserId,
        action: "invitation.created",
        entityType: "INVITATION",
        entityId: created.id,
        // Never log the token or its hash.
        metadata: { email, role, replacedPendingInvitations: revokedCount },
      },
    });

    return created;
  }, TRANSACTION_OPTIONS);

  return { invitation, token };
}

export function listPendingInvitations(organizationId) {
  return prisma.invitation.findMany({
    where: { organizationId, ...pendingWhere() },
    orderBy: { createdAt: "desc" },
    select: invitationSelect,
  });
}

export async function revokeInvitation({ organizationId, actorUserId, invitationId }) {
  return prisma.$transaction(async (tx) => {
    const invitation = await tx.invitation.findFirst({
      where: { id: invitationId, organizationId }, // tenant filter: other orgs' ids are "not found"
      select: { id: true, email: true, acceptedAt: true, revokedAt: true, expiresAt: true },
    });
    if (!invitation) throw invitationNotFound();

    const reason = unusableReason(invitation);
    if (reason) throw new AppError(409, "INVITATION_NOT_PENDING", `Cannot revoke: ${reason.message.toLowerCase()}`);

    // The extra conditions make the update a no-op if it was accepted in the meantime.
    const { count } = await tx.invitation.updateMany({
      where: { id: invitationId, organizationId, ...pendingWhere() },
      data: { revokedAt: new Date() },
    });
    if (count === 0) throw new AppError(409, "INVITATION_NOT_PENDING", "Cannot revoke: the invitation is no longer pending");

    await tx.auditLog.create({
      data: {
        organizationId,
        userId: actorUserId,
        action: "invitation.revoked",
        entityType: "INVITATION",
        entityId: invitationId,
        metadata: { email: invitation.email },
      },
    });

    return tx.invitation.findUniqueOrThrow({ where: { id: invitationId }, select: { ...invitationSelect, revokedAt: true } });
  }, TRANSACTION_OPTIONS);
}

// ── Invitee side (public preview + authenticated accept) ────────────────────────

/**
 * What the invite page shows before the person logs in. Holding the token is the
 * authorisation here, so we can show the invited email and whether an account exists for it
 * (which decides between "log in to accept" and "create an account").
 */
export async function previewInvitation(token) {
  if (!INVITE_TOKEN_PATTERN.test(token)) throw invitationNotFound();

  const invitation = await prisma.invitation.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      email: true,
      role: true,
      expiresAt: true,
      acceptedAt: true,
      revokedAt: true,
      organization: { select: { name: true } },
      invitedBy: { select: { user: { select: { name: true } } } },
    },
  });
  if (!invitation) throw invitationNotFound();

  const reason = unusableReason(invitation);
  if (reason) throw reason;

  const account = await prisma.user.findUnique({ where: { email: invitation.email }, select: { id: true } });

  return {
    organization: { name: invitation.organization.name },
    email: invitation.email,
    role: invitation.role,
    expiresAt: invitation.expiresAt,
    invitedByName: invitation.invitedBy.user.name,
    accountExists: Boolean(account),
  };
}

/**
 * Accepts an invitation for the logged-in user. Single use is enforced by locking the
 * invitation row (SELECT ... FOR UPDATE): a second, simultaneous accept waits for the first
 * to commit, then sees acceptedAt and fails with INVITATION_USED.
 */
export async function acceptInvitation({ token, userId }) {
  if (!INVITE_TOKEN_PATTERN.test(token)) throw invitationNotFound();
  const tokenHash = hashToken(token);

  const result = await prisma.$transaction(async (tx) => {
    // Prisma has no FOR UPDATE in its query API, hence the raw query (parameterised: safe).
    const locked = await tx.$queryRaw`SELECT "id", "organizationId" FROM "Invitation" WHERE "tokenHash" = ${tokenHash} FOR UPDATE`;
    if (locked.length === 0) throw invitationNotFound();
    const { id: invitationId, organizationId } = locked[0];

    await lockOrganizationMembers(tx, organizationId);

    const invitation = await tx.invitation.findUniqueOrThrow({
      where: { id: invitationId },
      select: { email: true, role: true, expiresAt: true, acceptedAt: true, revokedAt: true },
    });
    const reason = unusableReason(invitation);
    if (reason) throw reason;

    const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } });
    if (user.email !== invitation.email) {
      // Both are stored lower-cased, so a plain comparison is enough.
      throw new AppError(
        403,
        "INVITATION_EMAIL_MISMATCH",
        "This invitation was sent to a different email address. Log in with the invited email to accept it",
      );
    }

    const existing = await tx.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      select: { isActive: true },
    });
    if (existing?.isActive) throw new AppError(409, "ALREADY_MEMBER", "You are already a member of this organization");
    if (existing) {
      throw new AppError(
        409,
        "MEMBER_DEACTIVATED",
        "Your membership in this organization was deactivated. Ask an admin to reactivate it",
      );
    }

    await assertWithinPlanLimit(tx, organizationId, "members");

    const member = await tx.organizationMember.create({
      data: { organizationId, userId, role: invitation.role },
      select: { id: true, role: true },
    });

    await tx.invitation.update({ where: { id: invitationId }, data: { acceptedAt: new Date() } });

    await tx.auditLog.create({
      data: {
        organizationId,
        userId,
        action: "invitation.accepted",
        entityType: "INVITATION",
        entityId: invitationId,
        metadata: { memberId: member.id, role: member.role },
      },
    });

    const organization = await tx.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { id: true, name: true, slug: true },
    });

    return { organization, membership: { memberId: member.id, role: member.role } };
  }, TRANSACTION_OPTIONS);
  await invalidateDashboard(result.organization.id); // a new member for the employee analytics
  return result;
}
