import { getDashboard } from "../dashboard/dashboard.service.js";
import { getEmployeeAnalytics, getSalesAnalytics } from "./analytics.service.js";

// X-Cache: HIT, MISS or BYPASS shows the Redis cache at work.
const send = (res, key, { value, status }) => {
  res.set("X-Cache", status);
  res.json({ success: true, data: { [key]: value } });
};

export async function dashboard(req, res) {
  send(res, "dashboard", await getDashboard(req.tenant));
}

export async function sales(req, res) {
  send(res, "sales", await getSalesAnalytics(req.tenant, req.validated.query));
}

export async function employees(req, res) {
  send(res, "employees", await getEmployeeAnalytics(req.tenant));
}
