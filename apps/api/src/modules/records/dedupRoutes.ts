import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { checkDuplicateValue, findPotentialDuplicates, mergeRecords } from "./dedupService.js";

const DuplicatesQuery = z.object({ property: z.string().min(1) });
const MergeBody = z.object({ primaryRecordId: z.string().uuid(), duplicateRecordId: z.string().uuid() });
const DuplicateCheckQuery = z.object({ property: z.string().min(1), value: z.string().min(1), excludeRecordId: z.string().uuid().optional() });

export async function dedupRoutes(app: FastifyInstance) {
  app.get("/records/:objectTypeName/duplicates", async (req) => {
    const session = requireSession(req);
    const { objectTypeName } = req.params as { objectTypeName: string };
    const { property } = DuplicatesQuery.parse(req.query);
    return withTenant(session.tenantId, (db) =>
      findPotentialDuplicates(db, { tenantId: session.tenantId, objectTypeName, propertyName: property }),
    );
  });

  // Real-time duplicate warning at record creation (added 2026-12-12) -
  // the synchronous, single-value counterpart to the scan above, meant to
  // be called as a create/edit form's field loses focus.
  app.get("/records/:objectTypeName/duplicate-check", async (req) => {
    const session = requireSession(req);
    const { objectTypeName } = req.params as { objectTypeName: string };
    const { property, value, excludeRecordId } = DuplicateCheckQuery.parse(req.query);
    return withTenant(session.tenantId, (db) =>
      checkDuplicateValue(db, { tenantId: session.tenantId, objectTypeName, propertyName: property, value, excludeRecordId }),
    );
  });

  app.post("/records/:objectTypeName/merge", async (req) => {
    const session = requireSession(req);
    const { objectTypeName } = req.params as { objectTypeName: string };
    const body = MergeBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      mergeRecords(db, {
        tenantId: session.tenantId,
        objectTypeName,
        primaryRecordId: body.primaryRecordId,
        duplicateRecordId: body.duplicateRecordId,
        actorType: "USER",
        actorId: session.userId,
      }),
    );
  });
}
