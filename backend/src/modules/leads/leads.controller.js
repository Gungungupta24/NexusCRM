import * as service from "./leads.service.js";

export async function list(req, res) {
  const { leads, meta } = await service.listLeads(req.tenant, req.validated.query);
  res.json({ success: true, data: { leads }, meta });
}

export async function getOne(req, res) {
  const lead = await service.getLead(req.tenant, req.validated.params.leadId);
  res.json({ success: true, data: { lead } });
}

export async function create(req, res) {
  const lead = await service.createLead(req.tenant, req.auth.userId, req.validated.body);
  res.status(201).json({ success: true, data: { lead } });
}

export async function update(req, res) {
  const { params, body } = req.validated;
  const lead = await service.updateLead(req.tenant, req.auth.userId, params.leadId, body);
  res.json({ success: true, data: { lead } });
}

export async function assign(req, res) {
  const { params, body } = req.validated;
  const lead = await service.assignLead(req.tenant, req.auth.userId, params.leadId, body.memberId);
  res.json({ success: true, data: { lead } });
}

export async function allocate(req, res) {
  const lead = await service.requestAllocation(req.tenant, req.auth.userId, req.validated.params.leadId);
  res.status(202).json({ success: true, data: { lead } }); // 202 Accepted: the worker does the rest
}

export async function convert(req, res) {
  const result = await service.convertLead(req.tenant, req.auth.userId, req.validated.params.leadId);
  res.status(201).json({ success: true, data: result });
}

export async function archive(req, res) {
  const lead = await service.archiveLead(req.tenant, req.auth.userId, req.validated.params.leadId);
  res.json({ success: true, data: { lead } });
}
