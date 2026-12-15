import { getDashboard } from "./dashboard.service.js";

export async function show(req, res) {
  const { value, status } = await getDashboard(req.tenant);
  res.set("X-Cache", status); // HIT, MISS or BYPASS: shows the cache at work
  res.json({ success: true, data: { dashboard: value } });
}
