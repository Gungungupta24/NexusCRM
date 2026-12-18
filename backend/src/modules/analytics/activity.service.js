// "Recent activities" for the dashboard, read from AuditLog.
//
// Everybody sees changes to records they can open (the same scope functions as the lists);
// admins also see changes to records that are now archived or deleted, without a link.
// Only customers, leads, deals and tasks are shown: every change to them invalidates the
// dashboard cache, so the cached feed is never older than the figures next to it.
import { prisma } from "../../config/prisma.js";
import { customerScope } from "../customers/customers.service.js";
import { dealScope } from "../deals/deals.service.js";
import { leadScope } from "../leads/leads.service.js";
import { taskScope } from "../tasks/tasks.scope.js";

const ENTITIES = {
  CUSTOMER: { model: "customer", scope: customerScope, label: "name", archivable: true },
  LEAD: { model: "lead", scope: leadScope, label: "name", archivable: true },
  DEAL: { model: "deal", scope: dealScope, label: "title" },
  TASK: { model: "task", scope: taskScope, label: "title" },
};
const ENTITY_TYPES = Object.keys(ENTITIES);

// Metadata can hold member ids and amounts; only these simple fields are passed on.
const ASSIGNMENTS = new Set(["lead.assigned", "lead.auto_assigned", "deal.assigned"]);
const STATUS_CHANGES = new Set(["lead.status_changed", "deal.stage_changed"]);

const BATCH_SIZE = 40;
const MAX_BATCHES = 3; // an employee may be allowed to see only few of the latest entries

// Finds the names of the referenced records the tenant can see; admins also get the others.
async function lookUpEntities(tenant, rows) {
  const isAdmin = tenant.role === "ADMIN";
  const lookups = ENTITY_TYPES.map(async (type) => {
    const ids = [...new Set(rows.filter((row) => row.entityType === type && row.entityId).map((row) => row.entityId))];
    if (ids.length === 0) return [];
    const { model, scope, label, archivable } = ENTITIES[type];
    const [visible, all] = await Promise.all([
      prisma[model].findMany({ where: { AND: [scope(tenant), { id: { in: ids } }] }, select: { id: true } }),
      prisma[model].findMany({
        where: { organizationId: tenant.organizationId, id: { in: ids } },
        select: { id: true, [label]: true, ...(archivable ? { archivedAt: true } : {}) },
      }),
    ]);
    const canOpen = new Set(visible.map((record) => record.id));
    return all
      .filter((record) => isAdmin || canOpen.has(record.id))
      .map((record) => [`${type}:${record.id}`, { name: record[label], canOpen: canOpen.has(record.id) }]);
  });
  return new Map((await Promise.all(lookups)).flat());
}

async function memberNames(organizationId, memberIds) {
  if (memberIds.length === 0) return new Map();
  const members = await prisma.organizationMember.findMany({
    where: { organizationId, id: { in: memberIds } },
    select: { id: true, user: { select: { name: true } } },
  });
  return new Map(members.map((member) => [member.id, member.user.name]));
}

function toActivity(row, entity, names) {
  const meta = row.metadata ?? {};
  let details;
  if (STATUS_CHANGES.has(row.action)) details = { from: meta.from, to: meta.to };
  if (ASSIGNMENTS.has(row.action)) details = { assigneeName: (meta.to && names.get(meta.to)) ?? null };
  return {
    id: row.id,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    entityName: entity?.name ?? null, // null: deleted (only admins see those)
    canOpen: entity?.canOpen ?? false,
    actorName: row.user?.name ?? null, // null: done by the system (e.g. automatic assignment)
    createdAt: row.createdAt,
    ...(details ? { details } : {}),
  };
}

export async function recentActivity(tenant, limit = 8) {
  const isAdmin = tenant.role === "ADMIN";
  const result = [];
  let cursor;

  for (let batch = 0; batch < MAX_BATCHES && result.length < limit; batch++) {
    const rows = await prisma.auditLog.findMany({
      where: { organizationId: tenant.organizationId, entityType: { in: ENTITY_TYPES } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: BATCH_SIZE,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: { id: true, action: true, entityType: true, entityId: true, metadata: true, createdAt: true, user: { select: { name: true } } },
    });
    if (rows.length === 0) break;
    cursor = rows.at(-1).id;

    const assigneeIds = rows.filter((row) => ASSIGNMENTS.has(row.action) && row.metadata?.to).map((row) => row.metadata.to);
    const [entities, names] = await Promise.all([
      lookUpEntities(tenant, rows),
      memberNames(tenant.organizationId, [...new Set(assigneeIds)]),
    ]);

    for (const row of rows) {
      const entity = entities.get(`${row.entityType}:${row.entityId}`);
      if (!entity && !isAdmin) continue; // not (or no longer) visible to this employee
      result.push(toActivity(row, entity, names));
      if (result.length === limit) break;
    }
    if (rows.length < BATCH_SIZE) break;
  }
  return result;
}
