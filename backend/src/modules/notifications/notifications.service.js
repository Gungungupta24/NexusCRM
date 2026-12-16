// In-app notifications. Everybody, admins included, sees only their own.
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../utils/AppError.js";
import { paginationMeta, toSkipTake } from "../../utils/listing.js";

const notificationSelect = {
  id: true,
  type: true,
  title: true,
  message: true,
  isRead: true,
  relatedEntityType: true,
  relatedEntityId: true,
  createdAt: true,
};

const ownNotifications = ({ organizationId, memberId }) => ({ organizationId, memberId });

/**
 * Creates a notification. Pass the transaction of the change it reports, so that either both
 * are saved or neither is. With a `deduplicationKey` that already exists, nothing happens
 * (skipDuplicates = INSERT ... ON CONFLICT DO NOTHING).
 */
export async function notify(tx, data) {
  await tx.notification.createMany({ data: [data], skipDuplicates: true });
}

export async function listNotifications(tenant, pagination) {
  const where = ownNotifications(tenant);
  const [notifications, total, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...toSkipTake(pagination),
      select: notificationSelect,
    }),
    prisma.notification.count({ where }),
    prisma.notification.count({ where: { ...where, isRead: false } }),
  ]);
  return { notifications, unreadCount, meta: paginationMeta(pagination, total) };
}

export async function markRead(tenant, notificationId) {
  const where = { id: notificationId, ...ownNotifications(tenant) };
  // isRead: false keeps the time of the first read when the request is repeated.
  await prisma.notification.updateMany({ where: { ...where, isRead: false }, data: { isRead: true, readAt: new Date() } });
  const notification = await prisma.notification.findFirst({ where, select: notificationSelect });
  if (!notification) throw AppError.notFound("Notification not found");
  return notification;
}

export async function markAllRead(tenant) {
  const { count } = await prisma.notification.updateMany({
    where: { ...ownNotifications(tenant), isRead: false },
    data: { isRead: true, readAt: new Date() },
  });
  return count;
}
