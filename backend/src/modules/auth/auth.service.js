import { Prisma } from "../../generated/prisma/client.ts";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../utils/AppError.js";
import { burnPasswordCheck, hashPassword, verifyPassword } from "../../utils/password.js";

// The only user fields ever sent to clients (never passwordHash).
export const publicUserSelect = {
  id: true,
  name: true,
  email: true,
  createdAt: true,
};

const invalidCredentials = () => new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");

export async function registerUser({ name, email, password }) {
  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (existing) throw AppError.conflict("An account with this email already exists");

  const passwordHash = await hashPassword(password);
  try {
    return await prisma.user.create({
      data: { name, email, passwordHash },
      select: publicUserSelect,
    });
  } catch (error) {
    // Two simultaneous registrations with the same email: the UNIQUE constraint decides.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw AppError.conflict("An account with this email already exists");
    }
    throw error;
  }
}

export async function loginUser({ email, password }) {
  const user = await prisma.user.findUnique({
    where: { email },
    select: { ...publicUserSelect, passwordHash: true, tokenVersion: true },
  });

  // Same error and (roughly) same timing whether the email or the password was wrong.
  if (!user) {
    await burnPasswordCheck(password);
    throw invalidCredentials();
  }
  if (!(await verifyPassword(password, user.passwordHash))) throw invalidCredentials();

  const { passwordHash: _omit, ...publicUser } = user;
  return publicUser; // includes tokenVersion for the session cookie; the controller drops it
}

// Current user + the organizations they can enter (active memberships only).
export async function getCurrentUser(userId) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      ...publicUserSelect,
      memberships: {
        where: { isActive: true },
        orderBy: { joinedAt: "asc" },
        select: {
          id: true,
          role: true,
          joinedAt: true,
          organization: { select: { id: true, name: true, slug: true } },
        },
      },
    },
  });
  if (!user) throw AppError.unauthorized("Session is no longer valid");

  const { memberships, ...profile } = user;
  return {
    user: profile,
    memberships: memberships.map(({ id, role, joinedAt, organization }) => ({
      memberId: id,
      role,
      joinedAt,
      organization,
    })),
  };
}
