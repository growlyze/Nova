import type { FastifyInstance } from "fastify";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { resolveRecordViewer } from "../../lib/recordViewer.js";
import { getTargetAccountDetail, listTargetAccounts } from "./targetAccountsService.js";

export async function targetAccountsRoutes(app: FastifyInstance) {
  app.get("/target-accounts", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      return listTargetAccounts(db, { tenantId: session.tenantId, viewer });
    });
  });

  app.get("/target-accounts/:companyId", async (req) => {
    const session = requireSession(req);
    const { companyId } = req.params as { companyId: string };
    return withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      return getTargetAccountDetail(db, { tenantId: session.tenantId, companyId, viewer });
    });
  });
}
