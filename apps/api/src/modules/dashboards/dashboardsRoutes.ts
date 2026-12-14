import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { resolveRecordViewer } from "../../lib/recordViewer.js";
import {
  createDashboard,
  DASHBOARD_DIGEST_FREQUENCIES,
  deleteDashboard,
  getDashboardResult,
  listDashboards,
  setDashboardDigest,
  setDashboardTiles,
} from "./dashboardsService.js";

const TileRef = z.object({ type: z.enum(["saved", "custom"]), id: z.string().uuid() });
const DigestBody = z.object({
  frequency: z.enum(DASHBOARD_DIGEST_FREQUENCIES).nullable(),
  recipientUserIds: z.array(z.string()),
});

export async function dashboardsRoutes(app: FastifyInstance) {
  app.get("/dashboards", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listDashboards(db, session.tenantId));
  });

  app.post("/dashboards", async (req, reply) => {
    const session = requireSession(req);
    const { name } = z.object({ name: z.string().min(1) }).parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createDashboard(db, { tenantId: session.tenantId, name, actorId: session.userId }),
    );
    return reply.code(201).send(created);
  });

  app.patch("/dashboards/:dashboardId/tiles", async (req) => {
    const session = requireSession(req);
    const { dashboardId } = req.params as { dashboardId: string };
    const { tiles } = z.object({ tiles: z.array(TileRef) }).parse(req.body);
    return withTenant(session.tenantId, (db) => setDashboardTiles(db, { tenantId: session.tenantId, dashboardId, tiles }));
  });

  app.get("/dashboards/:dashboardId/result", async (req) => {
    const session = requireSession(req);
    const { dashboardId } = req.params as { dashboardId: string };
    return withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      return getDashboardResult(db, { tenantId: session.tenantId, dashboardId, viewer });
    });
  });

  app.patch("/dashboards/:dashboardId/digest", async (req) => {
    const session = requireSession(req);
    const { dashboardId } = req.params as { dashboardId: string };
    const { frequency, recipientUserIds } = DigestBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      setDashboardDigest(db, { tenantId: session.tenantId, dashboardId, frequency, recipientUserIds }),
    );
  });

  app.delete("/dashboards/:dashboardId", async (req, reply) => {
    const session = requireSession(req);
    const { dashboardId } = req.params as { dashboardId: string };
    await withTenant(session.tenantId, (db) => deleteDashboard(db, { tenantId: session.tenantId, dashboardId }));
    return reply.code(204).send();
  });
}
