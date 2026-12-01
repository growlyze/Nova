import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { resolveRecordViewer } from "../../lib/recordViewer.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { computeRollupsForRecord, createRollupDefinition, listRollupDefinitions } from "./rollupsService.js";

const AggregateEnum = z.enum(["COUNT", "SUM", "AVG", "MIN", "MAX"]);

const CreateRollupBody = z.object({
  name: z.string().regex(/^[a-z][a-z0-9_]*$/),
  label: z.string().min(1),
  associationLabel: z.string().min(1),
  targetObjectType: z.string().min(1),
  aggregate: AggregateEnum,
  sourcePropertyName: z.string().optional(),
  filterPropertyName: z.string().optional(),
  filterValue: z.unknown().optional(),
});

export async function rollupsRoutes(app: FastifyInstance) {
  app.get("/object-types/:objectTypeName/rollups", async (req) => {
    const session = requireSession(req);
    const { objectTypeName } = req.params as { objectTypeName: string };
    return withTenant(session.tenantId, async (db) => {
      const objectType = await getObjectTypeByName(db, session.tenantId, objectTypeName);
      return listRollupDefinitions(db, session.tenantId, objectType.id);
    });
  });

  app.post("/object-types/:objectTypeName/rollups", async (req, reply) => {
    const session = requireSession(req);
    const { objectTypeName } = req.params as { objectTypeName: string };
    const body = CreateRollupBody.parse(req.body);
    const created = await withTenant(session.tenantId, async (db) => {
      const objectType = await getObjectTypeByName(db, session.tenantId, objectTypeName);
      return createRollupDefinition(db, { tenantId: session.tenantId, objectTypeId: objectType.id, ...body });
    });
    return reply.code(201).send(created);
  });

  // Computed on demand, not merged into every record read by default - see
  // docs/ARCHITECTURE.md on rollups being live-computed rather than cached.
  app.get("/records/:objectTypeName/:id/rollups", async (req) => {
    const session = requireSession(req);
    const { objectTypeName, id } = req.params as { objectTypeName: string; id: string };
    return withTenant(session.tenantId, async (db) => {
      const [objectType, viewer] = await Promise.all([
        getObjectTypeByName(db, session.tenantId, objectTypeName),
        resolveRecordViewer(db, session),
      ]);
      return computeRollupsForRecord(db, session.tenantId, objectType.id, id, viewer);
    });
  });
}
