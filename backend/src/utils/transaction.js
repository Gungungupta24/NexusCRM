// Shared helpers for interactive transactions.

// Prisma's default interactive-transaction timeout is 5s. Remote DB round trips (~250ms
// each from the dev machine) make a multi-query transaction take >1s, so allow headroom.
export const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 15_000 };

/**
 * Serialises membership changes inside ONE organization for the rest of the transaction.
 *
 * pg_advisory_xact_lock(key) blocks until no other transaction holds the same key, and is
 * released automatically at COMMIT/ROLLBACK. We derive the key from the organization id,
 * so different organizations never wait for each other.
 *
 * Why: rules like "an organization must keep at least one active admin" are check-then-write.
 * Without a lock, two admins deactivating each other at the same moment would both see
 * "another admin remains" and the organization would end up with none.
 */
export async function lockOrganizationMembers(tx, organizationId) {
  // $executeRaw (not $queryRaw): the function returns `void`, which Prisma cannot deserialise.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`members:${organizationId}`}, 0))`;
}
