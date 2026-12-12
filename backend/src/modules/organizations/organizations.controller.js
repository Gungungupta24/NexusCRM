import {
  createOrganization,
  getOrganization,
  listUserOrganizations,
  updateOrganization,
} from "./organizations.service.js";

export async function create(req, res) {
  const organization = await createOrganization(req.auth.userId, req.validated.body);
  res.status(201).json({ success: true, data: { organization } });
}

export async function list(req, res) {
  const organizations = await listUserOrganizations(req.auth.userId);
  res.json({ success: true, data: { organizations } });
}

export async function getOne(req, res) {
  const organization = await getOrganization(req.tenant.organizationId);
  res.json({
    success: true,
    data: { organization, membership: { memberId: req.tenant.memberId, role: req.tenant.role } },
  });
}

export async function update(req, res) {
  const organization = await updateOrganization(req.tenant.organizationId, req.auth.userId, req.validated.body);
  res.json({ success: true, data: { organization } });
}
