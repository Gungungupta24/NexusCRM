// Import this FIRST in tests that need a real Redis (before anything that loads config/env.js).
//
// Uses REDIS_URL from .env.test, or else from .env. Every key gets a random prefix, and cleanup
// deletes only keys with that prefix, so sharing the development Redis is safe.
// Other tests keep the unreachable placeholder URL and so also prove that the API works
// without Redis.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { parse } from "dotenv";

const fileEnv = (path) => (existsSync(path) ? parse(readFileSync(path)) : {});
const url = fileEnv(".env.test").REDIS_URL ?? fileEnv(".env").REDIS_URL;
if (!url) throw new Error("These tests need REDIS_URL in backend/.env.test or backend/.env");

const PREFIX = `test-${randomBytes(6).toString("hex")}:`;
process.env.REDIS_URL = url;
process.env.REDIS_KEY_PREFIX = PREFIX;

const { Redis } = await import("ioredis");
let raw = null; // without keyPrefix, so it sees full key names

export function rawRedis() {
  raw ??= new Redis(url);
  return raw;
}

export async function testKeys() {
  const keys = [];
  for await (const batch of rawRedis().scanStream({ match: `${PREFIX}*`, count: 500 })) keys.push(...batch);
  return [...new Set(keys)];
}

export async function clearTestKeys() {
  const keys = await testKeys();
  if (keys.some((key) => !key.startsWith(PREFIX))) throw new Error("Refusing to delete keys outside the test prefix");
  if (keys.length > 0) await rawRedis().del(...keys);
}

export async function closeTestRedis() {
  await clearTestKeys();
  raw?.disconnect();
  raw = null;
}

// Runs `action` while the app's Redis client is disconnected, then connects it again.
export async function withoutRedis(redis, action) {
  const ended = new Promise((resolve) => redis.once("end", resolve));
  redis.disconnect();
  await ended;
  try {
    await action();
  } finally {
    await redis.connect();
  }
}
