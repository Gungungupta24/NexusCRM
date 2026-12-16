// Which tasks somebody may see, and what "open" and "overdue" mean. Separate from
// tasks.service.js because the dashboard and the reminder worker need only this.
export const OPEN_TASK_STATUSES = ["PENDING", "IN_PROGRESS"];

export const isOpenTask = (status) => OPEN_TASK_STATUSES.includes(status);

// ADMIN: every task of the organization. EMPLOYEE: only tasks assigned to them.
export function taskScope({ organizationId, memberId, role }) {
  return { organizationId, ...(role === "ADMIN" ? {} : { assignedMemberId: memberId }) };
}

export const openTask = () => ({ status: { in: OPEN_TASK_STATUSES } });
// Overdue is calculated, not stored: a task becomes overdue by itself as time passes.
export const overdueTask = (now = new Date()) => ({ ...openTask(), dueDate: { lt: now } });
