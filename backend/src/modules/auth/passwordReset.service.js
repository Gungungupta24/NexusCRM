// "Forgot password" with single-use email links.
//
// Flow:
//   1. POST /auth/password-reset/request { email }: always the same 202 answer, whether or not
//      the account exists (no user enumeration). The work happens AFTER the answer is sent, so
//      the response time doesn't reveal it either.
//   2. If the account exists: older unused links are retired, a new random token is created
//      (only its SHA-256 hash is stored, as with invitations) and emailed as
//      <APP_URL>/reset-password#token=<token>. The token is in the URL FRAGMENT: browsers never
//      send fragments to servers, so it can't end up in server logs or Referer headers.
//   3. POST /auth/password-reset/confirm { token, password }: the token is claimed in one
//      atomic UPDATE (unused + not expired -> used), so it works exactly once even with two
//      simultaneous requests. The password is replaced and User.tokenVersion incremented,
//      which logs out every existing session. The caller gets a fresh session.
import { createHash, randomBytes } from "node:crypto";
import { emailEnabled, sendEmail } from "../../config/mailer.js";
import { env } from "../../config/env.js";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../utils/AppError.js";
import { hashPassword } from "../../utils/password.js";
import { TRANSACTION_OPTIONS } from "../../utils/transaction.js";
import { publicUserSelect } from "./auth.service.js";

export const RESET_TOKEN_TTL_MINUTES = 30;

const hashToken = (token) => createHash("sha256").update(token, "utf8").digest("hex");

const invalidToken = () =>
  new AppError(400, "INVALID_RESET_TOKEN", "This reset link is invalid, expired or already used. Please request a new one");

export function resetLink(token) {
  return `${env.APP_URL.replace(/\/$/, "")}/reset-password#token=${token}`;
}

/**
 * Creates a reset token for this email and sends the link. Resolves to true when an email was
 * sent. Never call it with `await` from a request: see requestPasswordReset.
 */
export async function sendPasswordReset(email) {
  if (!emailEnabled) {
    console.warn("[password-reset] email is not configured (SMTP_HOST), no reset link sent");
    return false;
  }
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, name: true } });
  if (!user) return false;

  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  await prisma.$transaction([
    // Only the newest link works: requesting again retires the previous ones.
    prisma.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: now } }),
    prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(token),
        expiresAt: new Date(now.getTime() + RESET_TOKEN_TTL_MINUTES * 60_000),
      },
    }),
  ]);

  await sendEmail({
    to: email,
    subject: "Reset your NexusCRM password",
    text: [
      `Hi ${user.name},`,
      "",
      "Someone (hopefully you) asked to reset the password of your NexusCRM account.",
      `Open this link within ${RESET_TOKEN_TTL_MINUTES} minutes to choose a new password:`,
      "",
      resetLink(token),
      "",
      "The link works once. If you didn't ask for it, ignore this email: your password stays the same.",
    ].join("\n"),
  });
  return true;
}

// Background work still running (tests wait for it; nothing else needs it).
export const pendingResetEmails = new Set();

// Starts the work and returns at once. Failures are logged without the email address or token.
export function requestPasswordReset(email) {
  const work = sendPasswordReset(email)
    .catch((error) => console.error(`[password-reset] could not send a reset link: ${error.message}`))
    .finally(() => pendingResetEmails.delete(work));
  pendingResetEmails.add(work);
}

export async function resetPassword({ token, password }) {
  // bcrypt is slow on purpose: hash before the transaction, not inside it.
  const passwordHash = await hashPassword(password);
  const tokenHash = hashToken(token);

  return prisma.$transaction(async (tx) => {
    const now = new Date();
    // Atomic claim: of two simultaneous requests with the same token, only one matches.
    const claimed = await tx.passwordResetToken.updateMany({
      where: { tokenHash, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (claimed.count !== 1) throw invalidToken();

    const { userId } = await tx.passwordResetToken.findUnique({ where: { tokenHash }, select: { userId: true } });
    // Any other open link of this user stops working too.
    await tx.passwordResetToken.updateMany({ where: { userId, usedAt: null }, data: { usedAt: now } });
    return tx.user.update({
      where: { id: userId },
      data: { passwordHash, tokenVersion: { increment: 1 } },
      select: { ...publicUserSelect, tokenVersion: true },
    });
  }, TRANSACTION_OPTIONS);
}
