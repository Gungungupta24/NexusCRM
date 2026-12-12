// Password hashing with bcrypt.
// bcrypt is deliberately slow and salts every hash, so leaked hashes are very
// expensive to brute-force, and two users with the same password get different hashes.
import bcrypt from "bcrypt";
import { env } from "../config/env.js";

export function hashPassword(plainPassword) {
  return bcrypt.hash(plainPassword, env.BCRYPT_ROUNDS);
}

export function verifyPassword(plainPassword, passwordHash) {
  return bcrypt.compare(plainPassword, passwordHash);
}

// A real hash of a random value, computed once. When a login email does not exist we
// still run bcrypt.compare against this, so "unknown email" and "wrong password" take
// the same time and attackers cannot discover registered emails by timing responses.
const dummyHashPromise = bcrypt.hash(`dummy-${Math.random()}`, env.BCRYPT_ROUNDS);

export async function burnPasswordCheck(plainPassword) {
  await bcrypt.compare(plainPassword, await dummyHashPromise);
  return false;
}
