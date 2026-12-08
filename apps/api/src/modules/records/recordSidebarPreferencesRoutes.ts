import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { getRecordSidebarPreference, setRecordSidebarPreference } from "./recordSidebarPreferencesService.js";

const SetSidebarBody = z.object({
  cardOrder: z.array(z.string()),
  hiddenCards: z.array(z.string()),
});

export async function recordSidebarPreferencesRoutes(app: FastifyInstance) {
  app.get("/record-sidebar-preferences/:objectTypeName", async (req) => {
    const session = requireSession(req);
    const { objectTypeName } = req.params as { objectTypeName: string };
    return withTenant(session.tenantId, (db) =>
      getRecordSidebarPreference(db, { tenantId: session.tenantId, userId: session.userId, objectTypeName }),
    );
  });

  app.put("/record-sidebar-preferences/:objectTypeName", async (req) => {
    const session = requireSession(req);
    const { objectTypeName } = req.params as { objectTypeName: string };
    const { cardOrder, hiddenCards } = SetSidebarBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      setRecordSidebarPreference(db, { tenantId: session.tenantId, userId: session.userId, objectTypeName, cardOrder, hiddenCards }),
    );
  });
}
