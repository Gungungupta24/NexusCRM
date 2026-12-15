import { invalidateScope } from "../../utils/cache.js";

export const DASHBOARD_SCOPE = "dashboard";
// Invalidation keeps the figures fresh; the TTL is the fallback if an invalidation is lost.
export const DASHBOARD_TTL_SECONDS = 60;

// Call after every committed change that can alter a dashboard figure.
export const invalidateDashboard = (organizationId) => invalidateScope(organizationId, DASHBOARD_SCOPE);
