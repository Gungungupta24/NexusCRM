import * as service from "./tasks.service.js";

export async function list(req, res) {
  const { tasks, meta } = await service.listTasks(req.tenant, req.validated.query);
  res.json({ success: true, data: { tasks }, meta });
}

export async function getOne(req, res) {
  const task = await service.getTask(req.tenant, req.validated.params.taskId);
  res.json({ success: true, data: { task } });
}

export async function create(req, res) {
  const task = await service.createTask(req.tenant, req.auth.userId, req.validated.body);
  res.status(201).json({ success: true, data: { task } });
}

export async function update(req, res) {
  const { params, body } = req.validated;
  const task = await service.updateTask(req.tenant, req.auth.userId, params.taskId, body);
  res.json({ success: true, data: { task } });
}

export async function remove(req, res) {
  const task = await service.deleteTask(req.tenant, req.auth.userId, req.validated.params.taskId);
  res.json({ success: true, data: { task } });
}
