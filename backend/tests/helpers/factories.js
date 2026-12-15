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

// Creates an invitation as `adminAgent` and returns { invitation, token }.
export async function inviteMember(adminAgent, organizationId, { email = uniqueEmail("invitee"), role = "EMPLOYEE" } = {}) {
  const res = await adminAgent
    .post(`/api/v1/organizations/${organizationId}/invitations`)
    .set("Origin", FRONTEND_ORIGIN)
    .send({ email, role });
  if (res.status !== 201) throw new Error(`invitation failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data;
}

// Shortcut for tests that need a membership but are not about onboarding:
// inserts the OrganizationMember row directly instead of going through an invitation.
export function addMember(organizationId, userId, { role = "EMPLOYEE", isActive = true } = {}) {
  return prisma.organizationMember.create({ data: { organizationId, userId, role, isActive } });
}

// State-changing request with the Origin header a browser would send.
//   send(agent, "post", url, body)
export function send(agent, method, url, body) {
  return agent[method](url).set("Origin", FRONTEND_ORIGIN).send(body);
}

// Bulk rows inserted directly, for tests about plan limits and pagination.
export function addCustomers(organizationId, createdByMemberId, count, data = {}) {
  return prisma.customer.createMany({
    data: Array.from({ length: count }, (_, i) => ({ organizationId, createdByMemberId, name: `Bulk customer ${i}`, ...data })),
  });
}

export function addLeads(organizationId, createdByMemberId, count, data = {}) {
  return prisma.lead.createMany({
    data: Array.from({ length: count }, (_, i) => ({ organizationId, createdByMemberId, name: `Bulk lead ${i}`, ...data })),
  });
}

export function setSubscription(organizationId, { plan, expiresAt }) {
  return prisma.subscription.update({ where: { organizationId }, data: { plan, expiresAt } });
}
