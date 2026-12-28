// The owner's weekly usage report (#638), on the Node API like /api/owner/funnel.
//   GET /api/owner/usage-report               the last completed week as JSON
//   GET /api/owner/usage-report?format=text   the same as plain text
// Sums only, no server and no person. Every owner role reads it (owner, support, billing).
import { getAdminApiToken, getCommonSecurityHeaders, methodNotAllowed, sendJson } from "../../lib/api-helpers.js";
import { resolveOwnerIdentity } from "../../lib/owner-access.js";
import { formatUsageReport, readUsageReport } from "../../services/usage-report.js";

const resolveByOwnerAccess = (req) => resolveOwnerIdentity(req, { adminToken: getAdminApiToken() });

/**
 * @param {{ read?: typeof readUsageReport, resolveIdentity?: (req: any) => Promise<any> }} [options]
 */
export function createOwnerUsageReportRoutesHandler({ read = readUsageReport, resolveIdentity = resolveByOwnerAccess } = {}) {
  return async function handleOwnerUsageReportRoutes({ req, res, requestUrl }) {
    if (requestUrl.pathname !== "/api/owner/usage-report") return false;
    if (req.method !== "GET") {
      methodNotAllowed(res, ["GET"]);
      return true;
    }
    if (!(await resolveIdentity(req))) {
      sendJson(res, 401, { error: "Owner-Anmeldung nötig." });
      return true;
    }
    try {
      const report = await read();
      if (!report.available) {
        sendJson(res, 503, { error: "Der Nutzungsbericht braucht MongoDB." });
        return true;
      }
      if (requestUrl.searchParams.get("format") === "text") {
        res.writeHead(200, { ...getCommonSecurityHeaders(), "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
        res.end(formatUsageReport(report));
        return true;
      }
      sendJson(res, 200, report);
    } catch {
      sendJson(res, 500, { error: "Der Nutzungsbericht konnte nicht gelesen werden." });
    }
    return true;
  };
}
