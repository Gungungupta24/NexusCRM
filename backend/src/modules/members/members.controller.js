import { listMembers, setMemberActive } from "./members.service.js";

export async function list(req, res) {
  const members = await listMembers(req.tenant.organizationId, req.validated.query);
  res.json({ success: true, data: { members } });
}

export async function update(req, res) {
  const member = await setMemberActive({
    organizationId: req.tenant.organizationId,
    actorMemberId: req.tenant.memberId,
    actorUserId: req.auth.userId,
    memberId: req.validated.params.memberId,
    isActive: req.validated.body.isActive,
  });
  res.json({ success: true, data: { member } });
}
