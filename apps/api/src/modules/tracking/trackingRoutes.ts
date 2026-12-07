import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { getLastActivityTimestamps, getRecordTimeline, getTrackingSnippet } from "./trackingService.js";

const LastActivityBody = z.object({ recordIds: z.array(z.string()).min(1).max(500) });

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

  // Bulk version of the above (added 2026-12-07, see docs/ARCHITECTURE.md ->
  // "Deal-rot staleness badge") - not nested under an object type, since the
  // underlying lookup has no notion of one; takes a flat list of ids
  // regardless of what type they belong to.
  app.post("/records/last-activity", async (req) => {
    const session = requireSession(req);
    const { recordIds } = LastActivityBody.parse(req.body);
    return withTenant(session.tenantId, (db) => getLastActivityTimestamps(db, session.tenantId, recordIds));
  });
}
