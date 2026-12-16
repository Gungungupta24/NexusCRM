// Sales pipeline: deal CRUD, stages, board totals, employee rules, history, tenant isolation.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { prisma } from "../../src/config/prisma.js";
import { addMember, createOrganization, registerAndLogin, send } from "../helpers/factories.js";
import { assertSafeTestDatabase, disconnectDatabase, resetDatabase } from "../helpers/testDb.js";

const app = createApp();
let admin, employee, outsider, org, otherOrg, member, adminMemberId, customer;

beforeAll(() => assertSafeTestDatabase());
afterAll(() => disconnectDatabase());

const addCustomer = (organizationId, createdByMemberId, name) =>
  prisma.customer.create({ data: { organizationId, createdByMemberId, name } });

beforeEach(async () => {
  await resetDatabase();
  admin = await registerAndLogin(app, { name: "Asha Admin" });
  employee = await registerAndLogin(app, { name: "Eli Employee" });
  outsider = await registerAndLogin(app, { name: "Omar Outsider" });
  org = await createOrganization(admin.agent, "Org A");
  otherOrg = await createOrganization(outsider.agent, "Org B");
  member = await addMember(org.id, employee.user.id);
  adminMemberId = org.membership.memberId;
  customer = await addCustomer(org.id, adminMemberId, "Acme");
});

const url = (rest = "", organizationId = org.id) => `/api/v1/organizations/${organizationId}/deals${rest}`;
const post = (agent, body) => send(agent, "post", url(), { title: "Deal", customerId: customer.id, ...body });
const patch = (agent, id, body, organizationId) => send(agent, "patch", url(`/${id}`, organizationId), body);
const move = (agent, id, stage, organizationId) => send(agent, "patch", url(`/${id}/stage`, organizationId), { stage });
const archiveCustomer = (id) => send(admin.agent, "delete", `/api/v1/organizations/${org.id}/customers/${id}`);
async function createDeal(agent, body) {
  const res = await post(agent, body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data.deal;
}
const addDeal = (data) =>
  prisma.deal.create({
    data: { organizationId: org.id, customerId: customer.id, assignedMemberId: adminMemberId, createdByMemberId: adminMemberId, title: "Deal", ...data },
  });
const titles = (res) => res.body.data.deals.map((deal) => deal.title).sort();

describe("deal CRUD", () => {
  it("creates, edits and deletes; money and dates keep their exact form", async () => {
    const deal = await createDeal(admin.agent, {
      title: " Website ", amount: "999999999999.99", expectedClosingDate: "2026-12-31", description: "", assignedMemberId: member.id,
    });
    expect(deal).toMatchObject({
      title: "Website", amount: "999999999999.99", expectedClosingDate: "2026-12-31", description: null, stage: "NEW", closedAt: null,
      customer: { id: customer.id, name: "Acme" }, assignedMember: { id: member.id, user: { name: "Eli Employee" } },
    });

    const edited = await patch(admin.agent, deal.id, { amount: "45000.5", expectedClosingDate: null });
    expect(edited.body.data.deal).toMatchObject({ amount: "45000.50", expectedClosingDate: null, title: "Website" });
    await patch(admin.agent, deal.id, { amount: "45000.50", title: "Website" }); // same values: no-op
    expect((await admin.agent.get(url(`/${deal.id}`))).body.data.deal.amount).toBe("45000.50");

    expect((await send(admin.agent, "delete", url(`/${deal.id}`))).status).toBe(200);
    expect((await admin.agent.get(url(`/${deal.id}`))).status).toBe(404);
    const audit = await prisma.auditLog.findMany({ where: { entityId: deal.id }, orderBy: { createdAt: "asc" } });
    expect(audit.map((entry) => entry.action)).toEqual(["deal.created", "deal.updated", "deal.deleted"]);
  });

  it("rejects invalid input", async () => {
    for (const body of [
      { title: " " }, { amount: 100 }, { amount: "-1" }, { amount: "1.005" }, { amount: "1e5" }, { amount: "1000000000000" },
      { expectedClosingDate: "2026-02-30" }, { customerId: "x" }, { stage: "WON" }, { organizationId: otherOrg.id },
    ]) {
      expect((await post(admin.agent, body)).status, JSON.stringify(body)).toBe(400);
    }
    const deal = await addDeal();
    for (const body of [{}, { stage: "WON" }, { customerId: customer.id }]) {
      expect((await patch(admin.agent, deal.id, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await move(admin.agent, deal.id, "CLOSED")).status).toBe(400);
    expect(await prisma.deal.count()).toBe(1);
  });

  it("refuses unusable customers and assignees", async () => {
    const foreign = await addCustomer(otherOrg.id, otherOrg.membership.memberId, "Foreign");
    const archived = await addCustomer(org.id, adminMemberId, "Archived");
    expect((await archiveCustomer(archived.id)).status).toBe(200);
    for (const customerId of [foreign.id, archived.id]) {
      expect((await post(admin.agent, { customerId })).body.error.code).toBe("INVALID_CUSTOMER");
    }

    const deal = await addDeal();
    await prisma.organizationMember.update({ where: { id: member.id }, data: { isActive: false } });
    for (const assignedMemberId of [member.id, otherOrg.membership.memberId]) {
      expect((await post(admin.agent, { assignedMemberId })).body.error.code).toBe("INVALID_ASSIGNEE");
      expect((await patch(admin.agent, deal.id, { assignedMemberId })).body.error.code).toBe("INVALID_ASSIGNEE");
    }
    expect(await prisma.deal.count()).toBe(1);
  });
});

describe("stages", () => {
  it("keeps closedAt in step with the stage and records the history", async () => {
    const { id } = await createDeal(admin.agent, { amount: "100" });
    const won = (await move(admin.agent, id, "WON")).body.data.deal;
    expect(won.stage).toBe("WON");
    expect(won.closedAt).not.toBeNull();

    const repeated = (await move(admin.agent, id, "WON")).body.data.deal;
    expect(repeated.closedAt).toBe(won.closedAt); // no-op

    expect((await move(admin.agent, id, "NEGOTIATION")).body.data.deal).toMatchObject({ stage: "NEGOTIATION", closedAt: null });
    expect((await admin.agent.get(url(`/${id}`))).body.data.deal.stage).toBe("NEGOTIATION");

    await patch(admin.agent, id, { amount: "250", assignedMemberId: member.id });
    const { activity } = (await admin.agent.get(url(`/${id}/activity`))).body.data;
    expect(activity.map((entry) => entry.action).sort()).toEqual(
      ["deal.assigned", "deal.created", "deal.stage_changed", "deal.stage_changed", "deal.updated"],
    );
    const entry = (action) => activity.find((item) => item.action === action);
    expect(entry("deal.assigned")).toMatchObject({ actorName: "Asha Admin", details: { from: "Asha Admin", to: "Eli Employee" } });
    expect(entry("deal.updated").details).toEqual({ changedFields: ["amount"], amount: { from: "100.00", to: "250.00" } });
    expect(entry("deal.stage_changed").details).toEqual({ from: "WON", to: "NEGOTIATION" }); // newest first
  });

  it("records a consistent history when two people move the same deal at once", async () => {
    const { id } = await addDeal({ assignedMemberId: member.id });
    const results = await Promise.all([move(admin.agent, id, "PROPOSAL"), move(employee.agent, id, "CONTACTED")]);
    expect(results.map((res) => res.status)).toEqual([200, 200]);

    const moves = (await prisma.auditLog.findMany({ where: { entityId: id } })).map((entry) => entry.metadata);
    const first = moves.find((entry) => entry.from === "NEW");
    const second = moves.find((entry) => entry !== first);
    expect(second.from).toBe(first.to); // a chain, not two moves that both start at NEW
    expect((await prisma.deal.findUnique({ where: { id } })).stage).toBe(second.to);
  });
});

describe("archiving customers", () => {
  it("is refused while deals are open; closed deals stay but can't be reopened", async () => {
    const { id } = await addDeal({ amount: "500" });
    const refused = await archiveCustomer(customer.id);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatchObject({ code: "CUSTOMER_HAS_OPEN_DEALS", details: { openDeals: 1 } });

    await move(admin.agent, id, "WON");
    expect((await archiveCustomer(customer.id)).status).toBe(200);
    expect((await move(admin.agent, id, "NEW")).body.error.code).toBe("CUSTOMER_ARCHIVED");
    expect((await move(admin.agent, id, "LOST")).status).toBe(200); // still closed, so allowed
    expect(titles(await admin.agent.get(url()))).toEqual(["Deal"]);
  });

  it("never leaves an archived customer with an open deal, even when both happen at once", async () => {
    for (let round = 0; round < 3; round += 1) {
      const target = await addCustomer(org.id, adminMemberId, `Race ${round}`);
      const [created, archived] = await Promise.all([post(admin.agent, { customerId: target.id }), archiveCustomer(target.id)]);
      expect([[201, 409], [400, 200]]).toContainEqual([created.status, archived.status]);
    }
  }, 60_000);
});

describe("board and list", () => {
  it("returns every stage in order, with exact totals and the expected card order", async () => {
    await addDeal({ title: "late", amount: "0.10", expectedClosingDate: new Date("2027-02-01") });
    await addDeal({ title: "none", amount: "0.20" });
    await addDeal({ title: "soon", amount: "100", expectedClosingDate: new Date("2027-01-01") });
    await addDeal({ title: "old win", stage: "WON", amount: "1", closedAt: new Date("2026-01-01") });
    await addDeal({ title: "new win", stage: "WON", amount: "2", closedAt: new Date("2026-02-01"), assignedMemberId: member.id });

    const { columns } = (await admin.agent.get(url("/board"))).body.data;
    expect(columns.map((column) => column.stage)).toEqual(["NEW", "CONTACTED", "PROPOSAL", "NEGOTIATION", "WON", "LOST"]);
    const summary = (column) => [column.count, column.totalAmount, column.deals.map((deal) => deal.title)];
    expect(summary(columns[0])).toEqual([3, "100.30", ["soon", "late", "none"]]);
    expect(summary(columns[1])).toEqual([0, "0.00", []]);
    expect(summary(columns[4])).toEqual([2, "3.00", ["new win", "old win"]]);

    const filtered = (await admin.agent.get(url(`/board?assignedMemberId=${member.id}&search=ACME`))).body.data.columns;
    expect(filtered.map((column) => column.count)).toEqual([0, 0, 0, 0, 1, 0]);
  });

  it("caps the cards of a column but not its count and total", async () => {
    await prisma.deal.createMany({
      data: Array.from({ length: 55 }, (_, i) => ({
        organizationId: org.id, customerId: customer.id, assignedMemberId: adminMemberId, createdByMemberId: adminMemberId, title: `D${i}`, amount: "10",
      })),
    });
    const [column] = (await admin.agent.get(url("/board"))).body.data.columns;
    expect(column).toMatchObject({ count: 55, totalAmount: "550.00" });
    expect(column.deals).toHaveLength(50);
  });

  it("filters the list by stage, customer and search, with pagination", async () => {
    const other = await addCustomer(org.id, adminMemberId, "100% Organic");
    await addDeal({ title: "A" });
    await addDeal({ title: "B", stage: "LOST" });
    await addDeal({ title: "C", customerId: other.id });
    const list = async (query) => titles(await admin.agent.get(url(`?${query}`)));
    expect(await list("stage=LOST")).toEqual(["B"]);
    expect(await list(`customerId=${other.id}`)).toEqual(["C"]);
    expect(await list("search=0%25")).toEqual(["C"]); // % is a normal character in the search
    const page = await admin.agent.get(url("?page=2&pageSize=2"));
    expect(page.body.meta).toEqual({ page: 2, pageSize: 2, total: 3, totalPages: 2 });
    expect(titles(page)).toEqual(["A"]);
  });
});

describe("employee access", () => {
  it("covers only their own deals and customers", async () => {
    const mine = await addDeal({ title: "Mine", assignedMemberId: member.id, amount: "5" });
    const other = await addDeal({ title: "Other", amount: "7" });
    const hidden = await addCustomer(org.id, adminMemberId, "Hidden");

    expect(titles(await employee.agent.get(url()))).toEqual(["Mine"]);
    expect(titles(await employee.agent.get(url(`?assignedMemberId=${adminMemberId}`)))).toEqual([]);
    const { columns } = (await employee.agent.get(url("/board"))).body.data;
    expect(columns[0]).toMatchObject({ count: 1, totalAmount: "5.00" });

    for (const res of [
      await employee.agent.get(url(`/${other.id}`)),
      await employee.agent.get(url(`/${other.id}/activity`)),
      await patch(employee.agent, other.id, { title: "X" }),
      await move(employee.agent, other.id, "WON"),
    ]) expect(res.status).toBe(404);

    expect((await patch(employee.agent, mine.id, { amount: "6" })).status).toBe(200);
    expect((await move(employee.agent, mine.id, "PROPOSAL")).status).toBe(200);
    expect((await patch(employee.agent, mine.id, { assignedMemberId: adminMemberId })).status).toBe(403);
    expect((await send(employee.agent, "delete", url(`/${mine.id}`))).status).toBe(403);

    // Acme is visible to them through the deal "Mine"; Hidden is not.
    expect((await createDeal(employee.agent, { title: "New" })).assignedMember.id).toBe(member.id);
    expect((await post(employee.agent, { assignedMemberId: adminMemberId })).status).toBe(403);
    expect((await post(employee.agent, { customerId: hidden.id })).body.error.code).toBe("INVALID_CUSTOMER");

    // Reassigned by the admin: access ends at once.
    expect((await patch(admin.agent, mine.id, { assignedMemberId: adminMemberId })).status).toBe(200);
    expect((await employee.agent.get(url(`/${mine.id}`))).status).toBe(404);
  }, 60_000);
});

describe("tenant isolation", () => {
  it("rejects every operation on another organization's deal, through either URL", async () => {
    const foreignCustomer = await addCustomer(otherOrg.id, otherOrg.membership.memberId, "Foreign");
    const foreignMemberId = otherOrg.membership.memberId;
    const foreign = await addDeal({
      organizationId: otherOrg.id, customerId: foreignCustomer.id, assignedMemberId: foreignMemberId, createdByMemberId: foreignMemberId, title: "Foreign",
    });
    for (const organizationId of [org.id, otherOrg.id]) {
      for (const res of [
        await admin.agent.get(url(`/${foreign.id}`, organizationId)),
        await admin.agent.get(url(`/${foreign.id}/activity`, organizationId)),
        await patch(admin.agent, foreign.id, { title: "Hacked" }, organizationId),
        await move(admin.agent, foreign.id, "WON", organizationId),
        await send(admin.agent, "delete", url(`/${foreign.id}`, organizationId)),
      ]) expect(res.status).toBe(404);
    }
    expect((await admin.agent.get(url("/board", otherOrg.id))).status).toBe(404);
    expect((await admin.agent.get(url("/board"))).body.data.columns.every((column) => column.count === 0)).toBe(true);
    expect(await prisma.deal.findUnique({ where: { id: foreign.id } })).toMatchObject({ title: "Foreign", stage: "NEW" });
  });
});
