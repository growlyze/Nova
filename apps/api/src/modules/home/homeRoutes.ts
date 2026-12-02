import type { FastifyInstance } from "fastify";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { getHomeSummary } from "./homeService.js";

export async function homeRoutes(app: FastifyInstance) {
  app.get("/home/summary", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => getHomeSummary(db, session.tenantId));
  });
}
