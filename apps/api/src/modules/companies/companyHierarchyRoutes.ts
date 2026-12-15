import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { requireObjectAction } from "../../lib/roles.js";
import { resolveRecordViewer } from "../../lib/recordViewer.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { getRecord } from "../records/recordsService.js";
import { getCompanyHierarchy, setCompanyParent } from "./companyHierarchyService.js";

const SetParentBody = z.object({ parentCompanyId: z.string().nullable() });

export async function companyHierarchyRoutes(app: FastifyInstance) {
  // Same nesting/auth shape as campaignAssetsRoutes.ts's GET
  // /records/:objectTypeName/:id/campaign-assets - object-level "view"
  // permission plus the record's own visibility rules. Always nested
  // under "company" specifically (not a generic objectTypeName param) -
  // this feature only ever applies to that one object type.
  app.get("/records/company/:id/hierarchy", async (req) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    const objectType = await withTenant(session.tenantId, (db) => getObjectTypeByName(db, session.tenantId, "company"));
    await requireObjectAction(req, { objectTypeId: objectType.id, action: "view" });

    return withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      await getRecord(db, session.tenantId, id, viewer);
      return getCompanyHierarchy(db, session.tenantId, id);
    });
  });

  app.put("/records/company/:id/hierarchy/parent", async (req, reply) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    const { parentCompanyId } = SetParentBody.parse(req.body);
    const objectType = await withTenant(session.tenantId, (db) => getObjectTypeByName(db, session.tenantId, "company"));
    await requireObjectAction(req, { objectTypeId: objectType.id, action: "edit", recordId: id });

    await withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      await getRecord(db, session.tenantId, id, viewer);
      if (parentCompanyId) await getRecord(db, session.tenantId, parentCompanyId, viewer);
      await setCompanyParent(db, { tenantId: session.tenantId, companyId: id, parentCompanyId, actorType: "USER", actorId: session.userId });
    });
    return reply.code(204).send();
  });
}
