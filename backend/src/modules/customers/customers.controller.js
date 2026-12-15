import * as service from "./customers.service.js";

export async function list(req, res) {
  const { customers, meta } = await service.listCustomers(req.tenant, req.validated.query);
  res.json({ success: true, data: { customers }, meta });
}

export async function getOne(req, res) {
  const customer = await service.getCustomer(req.tenant, req.validated.params.customerId);
  res.json({ success: true, data: { customer } });
}

export async function create(req, res) {
  const customer = await service.createCustomer(req.tenant, req.auth.userId, req.validated.body);
  res.status(201).json({ success: true, data: { customer } });
}

export async function update(req, res) {
  const { params, body } = req.validated;
  const customer = await service.updateCustomer(req.tenant, req.auth.userId, params.customerId, body);
  res.json({ success: true, data: { customer } });
}

export async function archive(req, res) {
  const customer = await service.archiveCustomer(req.tenant, req.auth.userId, req.validated.params.customerId);
  res.json({ success: true, data: { customer } });
}

export async function listNotes(req, res) {
  const { params, query } = req.validated;
  const { notes, meta } = await service.listNotes(req.tenant, params.customerId, query);
  res.json({ success: true, data: { notes }, meta });
}

export async function addNote(req, res) {
  const { params, body } = req.validated;
  const note = await service.addNote(req.tenant, params.customerId, body.body);
  res.status(201).json({ success: true, data: { note } });
}
