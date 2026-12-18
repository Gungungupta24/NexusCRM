// Contact rules shared by customers and leads (create, update, lead conversion).
import { AppError } from "./AppError.js";
import { CONTACT_REQUIRED_MESSAGE } from "./schemas.js";
import { lockOrganizationResource } from "./transaction.js";

// PATCH: only when the request touches email or phone, the record AFTER the change must still
// have one of them. Old records without any contact stay editable otherwise (an employee can
// only change a lead's status and couldn't add one).
export function assertContactKept(current, changes) {
  if (!("email" in changes) && !("phone" in changes)) return;
  const email = "email" in changes ? changes.email : current.email;
  const phone = "phone" in changes ? changes.phone : current.phone;
  if (email || phone) return;
  throw new AppError(400, "VALIDATION_ERROR", "Request validation failed", [
    { path: "email", message: CONTACT_REQUIRED_MESSAGE },
    { path: "phone", message: CONTACT_REQUIRED_MESSAGE },
  ]);
}

// Records that count as "the same person is already here". Archived customers and leads, and
// converted leads (that person is now a customer), may repeat an email.
const ACTIVE_RECORDS = {
  customer: { label: "customer", where: { archivedAt: null } },
  lead: { label: "lead", where: { archivedAt: null, status: { not: "CONVERTED" } } },
};

/**
 * Refuses a second active customer (or lead) with the same email in one organization.
 * Call inside the write transaction, before the insert/update. Emails are stored lower-cased.
 *
 * Race-free without a unique index (old data may contain duplicates, archived rows may repeat):
 * the advisory lock per organization + email makes two simultaneous writes of the same email
 * wait for each other, so the second one sees the first one's row.
 * Lock order: plan-limit lock or the record's row lock first, then this one.
 */
export async function assertUniqueEmail(tx, { organizationId, model, email, exceptId = null }) {
  if (!email) return;
  const { label, where } = ACTIVE_RECORDS[model];
  await lockOrganizationResource(tx, organizationId, `${model}-email:${email}`);
  const existing = await tx[model].findFirst({
    where: { organizationId, email, ...where, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  });
  if (existing) {
    // No id or name in the response: an employee may not be allowed to see that record.
    throw new AppError(409, "DUPLICATE_EMAIL", `A ${label} with this email already exists in your organization`, [
      { path: "email", message: `A ${label} with this email already exists` },
    ]);
  }
}
