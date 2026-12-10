import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { resolveRecordViewer } from "../../lib/recordViewer.js";
import { globalSearch } from "./searchService.js";

const SearchQuery = z.object({ q: z.string().min(1) });

export async function searchRoutes(app: FastifyInstance) {
  app.get("/search", async (req) => {
    const session = requireSession(req);
    const { q } = SearchQuery.parse(req.query);
    return withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      return globalSearch(db, session.tenantId, q, viewer);
    });
  });
}
