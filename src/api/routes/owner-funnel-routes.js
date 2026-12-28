// The owner cockpit's funnel (#527), on the Node API like /api/owner/status.
//   GET /api/owner/funnel?days=7|30|90   sums per day, no server and no person
// Every owner role reads it (owner, support, billing).
import { getAdminApiToken, methodNotAllowed, sendJson } from "../../lib/api-helpers.js";
import { resolveOwnerIdentity } from "../../lib/owner-access.js";
import { readFunnel } from "../../services/funnel-metrics.js";

const resolveByOwnerAccess = (req) => resolveOwnerIdentity(req, { adminToken: getAdminApiToken() });

/**
 * @param {{ read?: typeof readFunnel, resolveIdentity?: (req: any) => Promise<any> }} [options]
 */
export function createOwnerFunnelRoutesHandler({ read = readFunnel, resolveIdentity = resolveByOwnerAccess } = {}) {
  return async function handleOwnerFunnelRoutes({ req, res, requestUrl }) {
    if (requestUrl.pathname !== "/api/owner/funnel") return false;
    if (req.method !== "GET") {
      methodNotAllowed(res, ["GET"]);
      return true;
    }
    if (!(await resolveIdentity(req))) {
      sendJson(res, 401, { error: "Owner-Anmeldung nötig." });
      return true;
    }
    try {
      const result = await read({ days: Number(requestUrl.searchParams.get("days")) || 30 });
      if (!result.available) {
        sendJson(res, 503, { error: "Die Kennzahlen brauchen MongoDB." });
        return true;
      }
      sendJson(res, 200, result);
    } catch {
      sendJson(res, 500, { error: "Die Kennzahlen konnten nicht gelesen werden." });
    }
    return true;
  };
}
