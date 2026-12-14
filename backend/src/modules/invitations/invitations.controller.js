import {
  acceptInvitation,
  createInvitation,
  listPendingInvitations,
  previewInvitation,
  revokeInvitation,
} from "./invitations.service.js";

// ── Admin (tenant-scoped) ──

export async function create(req, res) {
  const { invitation, token } = await createInvitation({
    organizationId: req.tenant.organizationId,
    actorMemberId: req.tenant.memberId,
    actorUserId: req.auth.userId,
    ...req.validated.body,
  });
  // The plain token is returned exactly once; the frontend turns it into /invite/<token>.
  res.status(201).json({ success: true, data: { invitation, token } });
}

export async function list(req, res) {
  const invitations = await listPendingInvitations(req.tenant.organizationId);
  res.json({ success: true, data: { invitations } });
}

export async function revoke(req, res) {
  const invitation = await revokeInvitation({
    organizationId: req.tenant.organizationId,
    actorUserId: req.auth.userId,
    invitationId: req.validated.params.invitationId,
  });
  res.json({ success: true, data: { invitation } });
}

// ── Invitee (public preview, authenticated accept) ──

export async function preview(req, res) {
  const invitation = await previewInvitation(req.validated.params.token);
  res.json({ success: true, data: { invitation } });
}

export async function accept(req, res) {
  const result = await acceptInvitation({ token: req.validated.params.token, userId: req.auth.userId });
  res.status(201).json({ success: true, data: result });
}
