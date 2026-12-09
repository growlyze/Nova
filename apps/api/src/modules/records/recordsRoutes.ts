import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { assertFieldsEditable, getViewFieldRules, redactProperties, requireObjectAction } from "../../lib/roles.js";
import { resolveRecordViewer } from "../../lib/recordViewer.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord, deleteRecord, getRecord, listRecords, updateRecord } from "./recordsService.js";
import { getPropertyHistory } from "./propertyHistoryService.js";
import { FilterConfigSchema } from "../../lib/conditionMatching.js";

const ListQuery = z.object({
  filter: z.string().optional(),
  take: z.coerce.number().int().min(1).max(500).optional(),
  skip: z.coerce.number().int().min(0).optional(),
  search: z.string().min(1).optional(),
});

const RecordBody = z.object({
  properties: z.record(z.string(), z.unknown()),
  primaryLabel: z.string().optional(),
  // undefined = leave unchanged (PATCH) / unrestricted (POST); null = clear
  // the restriction; a string = restrict to that team.
  visibleTeamId: z.string().uuid().nullable().optional(),
});

export async function recordsRoutes(app: FastifyInstance) {
  app.get("/records/:objectTypeName", async (req) => {
    const session = requireSession(req);
    const { objectTypeName } = req.params as { objectTypeName: string };
    const query = ListQuery.parse(req.query);
    // The filter bar on the object workspace sends its {match, conditions}
    // group as a single JSON-encoded query param - re-validated with the
    // exact same schema a saved view's filterConfig uses, so an ad-hoc
    // filter and a saved one can never silently drift in shape. A
    // malformed (not-even-JSON) value becomes a clean 400 via ZodError,
    // not an uncaught SyntaxError falling through to a generic 500.
    let filter: z.infer<typeof FilterConfigSchema> | undefined;
    if (query.filter) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(query.filter);
      } catch {
        throw new z.ZodError([{ code: "custom", path: ["filter"], message: "filter must be valid JSON" }]);
      }
      filter = FilterConfigSchema.parse(parsed);
    }
    const objectType = await withTenant(session.tenantId, (db) => getObjectTypeByName(db, session.tenantId, objectTypeName));
    await requireObjectAction(req, { objectTypeId: objectType.id, action: "view" });
    return withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      const records = await listRecords(db, {
        tenantId: session.tenantId,
        objectTypeId: objectType.id,
        viewer,
        filter,
        take: query.take,
        skip: query.skip,
        search: query.search,
      });
      const rules = await getViewFieldRules(db, {
        userId: session.userId,
        role: session.role,
        objectTypeId: objectType.id,
        isTokenSession: !!req.tokenScopes,
      });
      if (!rules) return records;
      return records.map((r) => ({ ...r, properties: redactProperties(r.properties as Record<string, unknown>, rules) }));
    });
  });

  app.post("/records/:objectTypeName", async (req, reply) => {
    const session = requireSession(req);
    const { objectTypeName } = req.params as { objectTypeName: string };
    const body = RecordBody.parse(req.body);
    const objectType = await withTenant(session.tenantId, (db) => getObjectTypeByName(db, session.tenantId, objectTypeName));
    await requireObjectAction(req, { objectTypeId: objectType.id, action: "create" });
    await withTenant(session.tenantId, (db) =>
      assertFieldsEditable(db, {
        userId: session.userId,
        role: session.role,
        objectTypeId: objectType.id,
        properties: body.properties,
        isTokenSession: !!req.tokenScopes,
      }),
    );

    const created = await withTenant(session.tenantId, (db) =>
      createRecord(db, {
        tenantId: session.tenantId,
        objectTypeId: objectType.id,
        properties: body.properties,
        primaryLabel: body.primaryLabel,
        visibleTeamId: body.visibleTeamId,
        actorType: "USER",
        actorId: session.userId,
      }),
    );
    return reply.code(201).send(created);
  });

  app.get("/records/:objectTypeName/:id", async (req) => {
    const session = requireSession(req);
    const { objectTypeName, id } = req.params as { objectTypeName: string; id: string };
    const objectType = await withTenant(session.tenantId, (db) => getObjectTypeByName(db, session.tenantId, objectTypeName));
    await requireObjectAction(req, { objectTypeId: objectType.id, action: "view" });
    return withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      const record = await getRecord(db, session.tenantId, id, viewer);
      const rules = await getViewFieldRules(db, {
        userId: session.userId,
        role: session.role,
        objectTypeId: objectType.id,
        isTokenSession: !!req.tokenScopes,
      });
      if (!rules) return record;
      return { ...record, properties: redactProperties(record.properties as Record<string, unknown>, rules) };
    });
  });

  app.patch("/records/:objectTypeName/:id", async (req) => {
    const session = requireSession(req);
    const { objectTypeName, id } = req.params as { objectTypeName: string; id: string };
    const body = RecordBody.partial().parse(req.body);
    const objectType = await withTenant(session.tenantId, (db) => getObjectTypeByName(db, session.tenantId, objectTypeName));
    await requireObjectAction(req, { objectTypeId: objectType.id, action: "edit" });
    await withTenant(session.tenantId, (db) =>
      assertFieldsEditable(db, {
        userId: session.userId,
        role: session.role,
        objectTypeId: objectType.id,
        properties: body.properties ?? {},
        isTokenSession: !!req.tokenScopes,
      }),
    );

    return withTenant(session.tenantId, (db) =>
      updateRecord(db, {
        tenantId: session.tenantId,
        recordId: id,
        properties: body.properties ?? {},
        visibleTeamId: body.visibleTeamId,
        actorType: "USER",
        actorId: session.userId,
      }),
    );
  });

  // Same nesting/auth shape as trackingRoutes.ts's GET
  // /records/:objectTypeName/:id/timeline.
  app.get("/records/:objectTypeName/:id/property-history/:propertyName", async (req) => {
    const session = requireSession(req);
    const { objectTypeName, id, propertyName } = req.params as {
      objectTypeName: string;
      id: string;
      propertyName: string;
    };
    const objectType = await withTenant(session.tenantId, (db) => getObjectTypeByName(db, session.tenantId, objectTypeName));
    await requireObjectAction(req, { objectTypeId: objectType.id, action: "view" });
    return withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      await getRecord(db, session.tenantId, id, viewer); // visibility-gated, throws 404 if not visible
      const changes = await getPropertyHistory(db, { tenantId: session.tenantId, recordId: id, propertyName });
      return { propertyName, changes };
    });
  });

  app.delete("/records/:objectTypeName/:id", async (req, reply) => {
    const session = requireSession(req);
    const { objectTypeName, id } = req.params as { objectTypeName: string; id: string };
    const objectType = await withTenant(session.tenantId, (db) => getObjectTypeByName(db, session.tenantId, objectTypeName));
    await requireObjectAction(req, { objectTypeId: objectType.id, action: "delete" });

    await withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      await getRecord(db, session.tenantId, id, viewer); // visibility-gated, throws 404 if not visible
      await deleteRecord(db, { tenantId: session.tenantId, recordId: id, actorType: "USER", actorId: session.userId });
    });
    return reply.code(204).send();
  });
}
