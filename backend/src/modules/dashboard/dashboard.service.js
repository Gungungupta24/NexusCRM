// Dashboard figures for one organization, cached in Redis (cache-aside, see utils/cache.js).
// Served at GET /analytics/dashboard (modules/analytics); the Pro charts live there too.
import { prisma } from "../../config/prisma.js";
import { LeadStatus } from "../../generated/prisma/client.ts";
import { getOrLoad } from "../../utils/cache.js";
import { recentActivity } from "../analytics/activity.service.js";
import { ACTIVE_LEAD_STATUSES } from "../../utils/planLimits.js";
import { customerScope } from "../customers/customers.service.js";
import { dealScope } from "../deals/deals.service.js";
import { isOpenStage } from "../deals/deals.stages.js";
import { leadScope } from "../leads/leads.service.js";
import { openTask, overdueTask, taskScope } from "../tasks/tasks.scope.js";
import { DASHBOARD_SCOPE, DASHBOARD_TTL_SECONDS } from "./dashboard.cache.js";

// Uses the same scope functions as the lists, so an employee's figures cover exactly the
// records they can open.
async function loadDashboard(tenant) {
  const isAdmin = tenant.role === "ADMIN";
  const [customers, leadGroups, dealGroups, openTasks, overdueTasks, unassigned, activity] = await Promise.all([
    prisma.customer.count({ where: customerScope(tenant) }),
    prisma.lead.groupBy({ by: ["status"], where: leadScope(tenant), _count: { _all: true } }),
    prisma.deal.groupBy({ by: ["stage"], where: dealScope(tenant), _count: { _all: true }, _sum: { amount: true } }),
    prisma.task.count({ where: { AND: [taskScope(tenant), openTask()] } }),
    prisma.task.count({ where: { AND: [taskScope(tenant), overdueTask()] } }),
    isAdmin
      ? prisma.lead.count({ where: { ...leadScope(tenant), assignedMemberId: null, status: { in: ACTIVE_LEAD_STATUSES } } })
      : undefined,
    recentActivity(tenant),
  ]);

  const byStatus = Object.fromEntries(Object.keys(LeadStatus).map((status) => [status, 0]));
  for (const group of leadGroups) byStatus[group.status] = group._count._all;

  const countDeals = (matches) => dealGroups.reduce((sum, { stage, _count }) => (matches(stage) ? sum + _count._all : sum), 0);
  const won = dealGroups.find((group) => group.stage === "WON");

  return {
    customers: { total: customers },
    leads: {
      total: Object.values(byStatus).reduce((sum, count) => sum + count, 0),
      active: ACTIVE_LEAD_STATUSES.reduce((sum, status) => sum + byStatus[status], 0),
      converted: byStatus.CONVERTED,
      byStatus,
      ...(isAdmin ? { unassigned } : {}),
    },
    deals: {
      total: countDeals(() => true),
      open: countDeals(isOpenStage),
      won: countDeals((stage) => stage === "WON"),
      lost: countDeals((stage) => stage === "LOST"),
      // The agreed value of won deals, NOT money received: payments from customers aren't tracked.
      wonValue: won ? won._sum.amount.toFixed(2) : "0.00",
    },
    tasks: { open: openTasks, overdue: overdueTasks },
    recentActivity: activity,
    generatedAt: new Date().toISOString(),
  };
}

// Admins of an organization share one copy; each employee has their own, because their
// figures differ. The organization id is part of every key.
export function getDashboard(tenant) {
  return getOrLoad({
    organizationId: tenant.organizationId,
    scope: DASHBOARD_SCOPE,
    variant: tenant.role === "ADMIN" ? "admin" : `employee:${tenant.memberId}`,
    ttlSeconds: DASHBOARD_TTL_SECONDS,
    load: () => loadDashboard(tenant),
  });
}
