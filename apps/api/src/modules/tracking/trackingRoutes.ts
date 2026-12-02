import type { FastifyInstance } from "fastify";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { getRecordTimeline, getTrackingSnippet } from "./trackingService.js";

export async function trackingRoutes(app: FastifyInstance) {
  app.get("/tracking/snippet", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, async (db) => {
      const tenant = await db.tenant.findUniqueOrThrow({ where: { id: session.tenantId } });
      return { snippet: getTrackingSnippet(tenant.slug) };
    });
  });

  // Same nesting/auth shape as associationsRoutes.ts's
  // GET /records/:objectTypeName/:id/associations.
  app.get("/records/:objectTypeName/:id/timeline", async (req) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    return withTenant(session.tenantId, (db) => getRecordTimeline(db, session.tenantId, id));
  });
}
