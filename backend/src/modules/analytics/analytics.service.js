// Pro analytics: sales trends, conversion, pipeline and employee performance.
// All figures are computed by PostgreSQL (COUNT, SUM, GROUP BY) and cached in Redis under the
// dashboard scope, so every change that invalidates the dashboard refreshes these too.
import { hasProAccess } from "../../config/plans.js";
import { prisma } from "../../config/prisma.js";
import { DealStage, LeadSource, LeadStatus } from "../../generated/prisma/client.ts";
import { AppError } from "../../utils/AppError.js";
import { getOrLoad } from "../../utils/cache.js";
import { ACTIVE_LEAD_STATUSES } from "../../utils/planLimits.js";
import { getSubscription } from "../billing/subscription.service.js";
import { DASHBOARD_SCOPE, DASHBOARD_TTL_SECONDS } from "../dashboard/dashboard.cache.js";
import { dealScope } from "../deals/deals.service.js";
import { OPEN_DEAL_STAGES } from "../deals/deals.stages.js";
import { leadScope } from "../leads/leads.service.js";
import { OPEN_TASK_STATUSES, overdueTask } from "../tasks/tasks.scope.js";

export const TREND_MONTHS = 12;

// Checked on every request BEFORE the cache: a cached chart must never outlive the plan.
async function assertPro(organizationId) {
  if (!hasProAccess(await getSubscription(organizationId))) {
    throw new AppError(403, "PRO_REQUIRED", "Advanced analytics require the Pro plan");
  }
}

const money = (decimal) => (decimal ? decimal.toFixed(2) : "0.00");
// A share in percent with one decimal, or null when there is nothing to divide by.
const percent = (part, whole) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

/**
 * Won deals per calendar month, for the last 12 months including the current one, with the
 * month boundaries of `timeZone`. generate_series produces every month, so months without a
 * won deal appear with 0. The deal filter repeats dealScope: organization, plus the employee.
 */
async function monthlyWonDeals({ organizationId, memberId, role }, timeZone) {
  const assignee = role === "ADMIN" ? null : memberId;
  const rows = await prisma.$queryRaw`
    SELECT to_char(m.month, 'YYYY-MM') AS "month",
           count(d."id")::int AS "won",
           round(coalesce(sum(d."amount"), 0), 2)::text AS "value"
    FROM generate_series(
           date_trunc('month', now() AT TIME ZONE ${timeZone}) - make_interval(months => ${TREND_MONTHS - 1}),
           date_trunc('month', now() AT TIME ZONE ${timeZone}),
           interval '1 month'
         ) AS m(month)
    LEFT JOIN "Deal" d
      ON d."organizationId" = ${organizationId}::uuid
     AND d."stage" = 'WON'
     AND (${assignee}::uuid IS NULL OR d."assignedMemberId" = ${assignee}::uuid)
     AND d."closedAt" >= (m.month AT TIME ZONE ${timeZone})
     AND d."closedAt" < ((m.month + interval '1 month') AT TIME ZONE ${timeZone})
    GROUP BY m.month
    ORDER BY m.month`;
  return rows;
}

async function loadSales(tenant, timeZone) {
  const deals = dealScope(tenant);
  const [months, leadGroups, stageGroups, pipeline] = await Promise.all([
    monthlyWonDeals(tenant, timeZone),
    prisma.lead.groupBy({ by: ["source", "status"], where: leadScope(tenant), _count: { _all: true } }),
    prisma.deal.groupBy({ by: ["stage"], where: deals, _count: { _all: true }, _sum: { amount: true } }),
    prisma.deal.aggregate({ where: { AND: [deals, { stage: { in: OPEN_DEAL_STAGES } }] }, _count: { _all: true }, _sum: { amount: true } }),
  ]);

  const bySource = Object.fromEntries(Object.keys(LeadSource).map((source) => [source, { total: 0, converted: 0 }]));
  const byStatus = Object.fromEntries(Object.keys(LeadStatus).map((status) => [status, 0]));
  for (const { source, status, _count } of leadGroups) {
    bySource[source].total += _count._all;
    if (status === "CONVERTED") bySource[source].converted += _count._all;
    byStatus[status] += _count._all;
  }
  const totalLeads = Object.values(byStatus).reduce((sum, count) => sum + count, 0);
  const closedLeads = byStatus.CONVERTED + byStatus.LOST;

  return {
    timeZone,
    wonByMonth: months,
    leadConversion: {
      total: totalLeads,
      active: ACTIVE_LEAD_STATUSES.reduce((sum, status) => sum + byStatus[status], 0),
      converted: byStatus.CONVERTED,
      lost: byStatus.LOST,
      // Of all leads: how many became customers. Of decided leads: converted vs. lost.
      conversionRate: percent(byStatus.CONVERTED, totalLeads),
      closedConversionRate: percent(byStatus.CONVERTED, closedLeads),
    },
    leadSources: Object.entries(bySource).map(([source, { total, converted }]) => ({
      source,
      total,
      converted,
      conversionRate: percent(converted, total),
    })),
    dealsByStage: Object.keys(DealStage).map((stage) => {
      const group = stageGroups.find((item) => item.stage === stage);
      return { stage, count: group?._count._all ?? 0, value: money(group?._sum.amount) };
    }),
    // Plain sum of open deals, not weighted by probability.
    pipeline: { openDeals: pipeline._count._all, value: money(pipeline._sum.amount) },
    generatedAt: new Date().toISOString(),
  };
}

export async function getSalesAnalytics(tenant, { timeZone }) {
  await assertPro(tenant.organizationId);
  return getOrLoad({
    organizationId: tenant.organizationId,
    scope: DASHBOARD_SCOPE,
    // Everything the result depends on: role (and member) and the time zone.
    variant: `sales:${tenant.role === "ADMIN" ? "admin" : `employee:${tenant.memberId}`}:${timeZone}`,
    ttlSeconds: DASHBOARD_TTL_SECONDS,
    load: () => loadSales(tenant, timeZone),
  });
}

/**
 * One row per active member (admins too: deals and tasks can be assigned to them).
 * Admin only. Archived leads are left out, like everywhere else.
 */
async function loadEmployees({ organizationId }) {
  const now = new Date();
  const [members, leadGroups, dealGroups, openValues, taskGroups, overdueGroups] = await Promise.all([
    prisma.organizationMember.findMany({
      where: { organizationId, isActive: true },
      select: { id: true, role: true, user: { select: { name: true } } },
      orderBy: [{ role: "asc" }, { createdAt: "asc" }],
    }),
    prisma.lead.groupBy({
      by: ["assignedMemberId", "status"],
      where: { organizationId, archivedAt: null, assignedMemberId: { not: null } },
      _count: { _all: true },
    }),
    prisma.deal.groupBy({
      by: ["assignedMemberId", "stage"],
      where: { organizationId, stage: { in: ["WON", "LOST"] } },
      _count: { _all: true },
      _sum: { amount: true },
    }),
    prisma.deal.groupBy({
      by: ["assignedMemberId"],
      where: { organizationId, stage: { in: OPEN_DEAL_STAGES } },
      _count: { _all: true },
      _sum: { amount: true },
    }),
    prisma.task.groupBy({ by: ["assignedMemberId", "status"], where: { organizationId }, _count: { _all: true } }),
    prisma.task.groupBy({ by: ["assignedMemberId"], where: { organizationId, ...overdueTask(now) }, _count: { _all: true } }),
  ]);

  const count = (groups, memberId, match) =>
    groups.filter((group) => group.assignedMemberId === memberId && match(group)).reduce((sum, group) => sum + group._count._all, 0);

  const employees = members.map(({ id, role, user }) => {
    const leadsTotal = count(leadGroups, id, () => true);
    const converted = count(leadGroups, id, (group) => group.status === "CONVERTED");
    const lost = count(leadGroups, id, (group) => group.status === "LOST");
    const won = dealGroups.find((group) => group.assignedMemberId === id && group.stage === "WON");
    const dealsLost = count(dealGroups, id, (group) => group.stage === "LOST");
    const open = openValues.find((group) => group.assignedMemberId === id);
    const dealsWon = won?._count._all ?? 0;
    return {
      memberId: id,
      name: user.name,
      role,
      leads: {
        total: leadsTotal,
        active: count(leadGroups, id, (group) => ACTIVE_LEAD_STATUSES.includes(group.status)),
        converted,
        lost,
        conversionRate: percent(converted, leadsTotal),
      },
      deals: {
        open: open?._count._all ?? 0,
        openValue: money(open?._sum.amount),
        won: dealsWon,
        wonValue: money(won?._sum.amount),
        lost: dealsLost,
        winRate: percent(dealsWon, dealsWon + dealsLost),
      },
      tasks: {
        open: count(taskGroups, id, (group) => OPEN_TASK_STATUSES.includes(group.status)),
        overdue: count(overdueGroups, id, () => true),
        completed: count(taskGroups, id, (group) => group.status === "COMPLETED"),
      },
    };
  });
  return { employees, generatedAt: now.toISOString() };
}

export async function getEmployeeAnalytics(tenant) {
  await assertPro(tenant.organizationId);
  return getOrLoad({
    organizationId: tenant.organizationId,
    scope: DASHBOARD_SCOPE,
    variant: "employees",
    ttlSeconds: DASHBOARD_TTL_SECONDS,
    load: () => loadEmployees(tenant),
  });
}
