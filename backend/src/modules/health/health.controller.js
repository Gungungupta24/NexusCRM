import { getHealthStatus } from "./health.service.js";

// 200 when PostgreSQL and Redis are both reachable, 503 otherwise,
// so hosting platforms and uptime monitors can act on the status code alone.
export async function getHealth(_req, res) {
  const { healthy, report } = await getHealthStatus();
  res.status(healthy ? 200 : 503).json({ success: healthy, data: report });
}
