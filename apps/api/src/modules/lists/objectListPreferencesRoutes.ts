import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { getObjectListPreference, setObjectListPreference } from "./objectListPreferencesService.js";

const SetColumnsBody = z.object({ columns: z.array(z.string().min(1)) });

export async function objectListPreferencesRoutes(app: FastifyInstance) {
  app.get("/object-list-preferences/:objectTypeName", async (req) => {
    const session = requireSession(req);
    const { objectTypeName } = req.params as { objectTypeName: string };
    return withTenant(session.tenantId, (db) =>
      getObjectListPreference(db, { tenantId: session.tenantId, userId: session.userId, objectTypeName }),
    );
  });

  app.put("/object-list-preferences/:objectTypeName", async (req) => {
    const session = requireSession(req);
    const { objectTypeName } = req.params as { objectTypeName: string };
    const { columns } = SetColumnsBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      setObjectListPreference(db, { tenantId: session.tenantId, userId: session.userId, objectTypeName, columns }),
    );
  });
}
