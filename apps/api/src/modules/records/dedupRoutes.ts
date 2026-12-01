import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { findPotentialDuplicates, mergeRecords } from "./dedupService.js";

const DuplicatesQuery = z.object({ property: z.string().min(1) });
const MergeBody = z.object({ primaryRecordId: z.string().uuid(), duplicateRecordId: z.string().uuid() });

export async function dedupRoutes(app: FastifyInstance) {
  app.get("/records/:objectTypeName/duplicates", async (req) => {
    const session = requireSession(req);
    const { objectTypeName } = req.params as { objectTypeName: string };
    const { property } = DuplicatesQuery.parse(req.query);
    return withTenant(session.tenantId, (db) =>
      findPotentialDuplicates(db, { tenantId: session.tenantId, objectTypeName, propertyName: property }),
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
