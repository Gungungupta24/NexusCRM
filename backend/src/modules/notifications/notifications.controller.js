import * as service from "./notifications.service.js";

export async function list(req, res) {
  const { notifications, unreadCount, meta } = await service.listNotifications(req.tenant, req.validated.query);
  res.json({ success: true, data: { notifications, unreadCount }, meta });
}

export async function markRead(req, res) {
  const notification = await service.markRead(req.tenant, req.validated.params.notificationId);
  res.json({ success: true, data: { notification } });
}

export async function markAllRead(req, res) {
  const updated = await service.markAllRead(req.tenant);
  res.json({ success: true, data: { updated } });
}
