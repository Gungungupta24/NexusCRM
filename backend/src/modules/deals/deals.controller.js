import * as service from "./deals.service.js";

export async function list(req, res) {
  const { deals, meta } = await service.listDeals(req.tenant, req.validated.query);
  res.json({ success: true, data: { deals }, meta });
}

export async function board(req, res) {
  const columns = await service.getBoard(req.tenant, req.validated.query);
  res.json({ success: true, data: { columns } });
}

export async function getOne(req, res) {
  const deal = await service.getDeal(req.tenant, req.validated.params.dealId);
  res.json({ success: true, data: { deal } });
}

export async function create(req, res) {
  const deal = await service.createDeal(req.tenant, req.auth.userId, req.validated.body);
  res.status(201).json({ success: true, data: { deal } });
}

export async function update(req, res) {
  const { params, body } = req.validated;
  const deal = await service.updateDeal(req.tenant, req.auth.userId, params.dealId, body);
  res.json({ success: true, data: { deal } });
}

export async function move(req, res) {
  const { params, body } = req.validated;
  const deal = await service.moveDeal(req.tenant, req.auth.userId, params.dealId, body.stage);
  res.json({ success: true, data: { deal } });
}

export async function remove(req, res) {
  const deal = await service.deleteDeal(req.tenant, req.auth.userId, req.validated.params.dealId);
  res.json({ success: true, data: { deal } });
}

export async function listActivity(req, res) {
  const { params, query } = req.validated;
  const { activity, meta } = await service.listActivity(req.tenant, params.dealId, query);
  res.json({ success: true, data: { activity }, meta });
}
