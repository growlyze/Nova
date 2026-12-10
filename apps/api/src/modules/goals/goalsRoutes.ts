import type { FastifyInstance } from "fastify";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { resolveRecordViewer } from "../../lib/recordViewer.js";
import { listGoalsWithProgress } from "./goalsService.js";

/**
 * A goal's own CRUD (create/edit/delete) rides the generic /records/goal
 * routes - only the live progress computation needs a bespoke route, same
 * split as priceBooksRoutes.ts/currenciesRoutes.ts.
 */
export async function goalsRoutes(app: FastifyInstance) {
  app.get("/goals", async (req) => {
    const session = requireSession(req);
    const { mine } = req.query as { mine?: string };
    return withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      return listGoalsWithProgress(db, session.tenantId, viewer, mine === "true" ? { forUserId: session.userId } : undefined);
    });
  });
}
