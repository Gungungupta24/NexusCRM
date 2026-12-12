// Small helpers that create test data through the REAL API (so the same code paths
// as production are exercised), plus direct-DB helpers for things that have no API yet.
import request from "supertest";
import { prisma } from "../../src/config/prisma.js";

export const FRONTEND_ORIGIN = "http://localhost:5173";
export const DEFAULT_PASSWORD = "Passw0rd!test";

let counter = 0;
export function uniqueEmail(prefix = "user") {
  counter += 1;
  return `${prefix}.${Date.now()}.${counter}@example.test`;
}

// Registers a user and returns a supertest agent that keeps the session cookie.
export async function registerAndLogin(app, { name = "Test User", email = uniqueEmail(), password = DEFAULT_PASSWORD } = {}) {
  const agent = request.agent(app);
  const res = await agent.post("/api/v1/auth/register").set("Origin", FRONTEND_ORIGIN).send({ name, email, password });
  if (res.status !== 201) throw new Error(`registration failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { agent, user: res.body.data.user };
}

export async function createOrganization(agent, name = "Test Org") {
  const res = await agent.post("/api/v1/organizations").set("Origin", FRONTEND_ORIGIN).send({ name });
  if (res.status !== 201) throw new Error(`org creation failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data.organization;
}

// Employee onboarding has no API until Day 3, so tests insert the membership directly.
export function addMember(organizationId, userId, { role = "EMPLOYEE", isActive = true } = {}) {
  return prisma.organizationMember.create({ data: { organizationId, userId, role, isActive } });
}
