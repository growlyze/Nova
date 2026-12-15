import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import {
  assertFieldsEditable,
  ForbiddenError,
  getViewFieldRules,
  recordMatchesScope,
  redactProperties,
  requireObjectAction,
  resolveHumanObjectActionScope,
} from "../../lib/roles.js";
import { resolveRecordViewer } from "../../lib/recordViewer.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord, deleteRecord, getRecord, listDeletedRecords, listRecords, purgeRecord, restoreRecord, updateRecord } from "./recordsService.js";
import { assertStageAllowsCreate } from "../pipelines/pipelinesService.js";
import { getPropertyHistory } from "./propertyHistoryService.js";
import { FilterConfigSchema } from "../../lib/conditionMatching.js";
import { applyCalculatedProperties, stripCalculatedProperties } from "../properties/calculatedProperties.js";
import { addToStaticList, removeFromStaticList } from "../lists/listsService.js";
import { enrollRecord } from "../email/sequencesService.js";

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

// HubSpot's list-view checkbox-select + bulk action bar (edit a property /
// delete / add to a static list / enroll in a sequence across many records
// at once). A single discriminated-union endpoint rather than one route per
// action: every action already has a single-record service function
// (updateRecord/deleteRecord/addToStaticList/removeFromStaticList/
// enrollRecord) with its own validation and audit trail - this just loops
// over recordIds calling the right one, so a batch's authorization and side
// effects are identical to doing each one by hand, one at a time.
const BulkActionBody = z.discriminatedUnion("action", [
  z.object({ action: z.literal("update"), recordIds: z.array(z.string().uuid()).min(1).max(500), properties: z.record(z.string(), z.unknown()) }),
  z.object({ action: z.literal("delete"), recordIds: z.array(z.string().uuid()).min(1).max(500) }),
  z.object({ action: z.literal("add_to_list"), recordIds: z.array(z.string().uuid()).min(1).max(500), listId: z.string().uuid() }),
  z.object({ action: z.literal("remove_from_list"), recordIds: z.array(z.string().uuid()).min(1).max(500), listId: z.string().uuid() }),
  z.object({ action: z.literal("enroll_in_sequence"), recordIds: z.array(z.string().uuid()).min(1).max(500), sequenceId: z.string().uuid() }),
]);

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
      return records.map((r) => {
        const computed = applyCalculatedProperties(objectType.properties, r.properties as Record<string, unknown>);
        return { ...r, properties: rules ? redactProperties(computed, rules) : computed };
      });
    });
  });

  app.post("/records/:objectTypeName", async (req, reply) => {
    const session = requireSession(req);
    const { objectTypeName } = req.params as { objectTypeName: string };
    const body = RecordBody.parse(req.body);
    const objectType = await withTenant(session.tenantId, (db) => getObjectTypeByName(db, session.tenantId, objectTypeName));
    await requireObjectAction(req, { objectTypeId: objectType.id, action: "create" });
    const properties = stripCalculatedProperties(objectType.properties, body.properties);
    await withTenant(session.tenantId, (db) =>
      assertFieldsEditable(db, {
        userId: session.userId,
        role: session.role,
        objectTypeId: objectType.id,
        properties,
        isTokenSession: !!req.tokenScopes,
      }),
    );
    // Stage-entry restriction (added 2026-12-15) - a no-op for the common
    // case (most object types have no pipeline, and most creates don't set
    // stage_id at all) since assertStageAllowsCreate only queries when a
    // stage_id is actually present.
    if (typeof properties.stage_id === "string" && properties.stage_id) {
      await withTenant(session.tenantId, (db) =>
        assertStageAllowsCreate(db, { tenantId: session.tenantId, objectTypeName, stageId: properties.stage_id as string }),
      );
    }

    const created = await withTenant(session.tenantId, (db) =>
      createRecord(db, {
        tenantId: session.tenantId,
        objectTypeId: objectType.id,
        properties,
        primaryLabel: body.primaryLabel,
        visibleTeamId: body.visibleTeamId,
        actorType: "USER",
        actorId: session.userId,
      }),
    );
    return reply
      .code(201)
      .send({ ...created, properties: applyCalculatedProperties(objectType.properties, created.properties as Record<string, unknown>) });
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
      const computed = applyCalculatedProperties(objectType.properties, record.properties as Record<string, unknown>);
      return { ...record, properties: rules ? redactProperties(computed, rules) : computed };
    });
  });

  app.patch("/records/:objectTypeName/:id", async (req) => {
    const session = requireSession(req);
    const { objectTypeName, id } = req.params as { objectTypeName: string; id: string };
    const body = RecordBody.partial().parse(req.body);
    const objectType = await withTenant(session.tenantId, (db) => getObjectTypeByName(db, session.tenantId, objectTypeName));
    await requireObjectAction(req, { objectTypeId: objectType.id, action: "edit", recordId: id });
    const properties = stripCalculatedProperties(objectType.properties, body.properties ?? {});
    await withTenant(session.tenantId, (db) =>
      assertFieldsEditable(db, {
        userId: session.userId,
        role: session.role,
        objectTypeId: objectType.id,
        properties,
        isTokenSession: !!req.tokenScopes,
      }),
    );

    const updated = await withTenant(session.tenantId, (db) =>
      updateRecord(db, {
        tenantId: session.tenantId,
        recordId: id,
        properties,
        visibleTeamId: body.visibleTeamId,
        actorType: "USER",
        actorId: session.userId,
      }),
    );
    return { ...updated, properties: applyCalculatedProperties(objectType.properties, updated.properties as Record<string, unknown>) };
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
    await requireObjectAction(req, { objectTypeId: objectType.id, action: "delete", recordId: id });

    await withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      await getRecord(db, session.tenantId, id, viewer); // visibility-gated, throws 404 if not visible
      await deleteRecord(db, { tenantId: session.tenantId, recordId: id, actorType: "USER", actorId: session.userId });
    });
    return reply.code(204).send();
  });

  // Recycle bin (added 2026-12-12, see docs/ARCHITECTURE.md -> "Recycle
  // bin / restore deleted records") - same gating as the DELETE route
  // above: viewing/restoring/purging the bin all require "delete" on this
  // object type, since that's already the permission that put something
  // there in the first place.
  app.get("/records/:objectTypeName/deleted", async (req) => {
    const session = requireSession(req);
    const { objectTypeName } = req.params as { objectTypeName: string };
    const query = ListQuery.parse(req.query);
    const objectType = await withTenant(session.tenantId, (db) => getObjectTypeByName(db, session.tenantId, objectTypeName));
    await requireObjectAction(req, { objectTypeId: objectType.id, action: "delete" });
    return withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      return listDeletedRecords(db, { tenantId: session.tenantId, objectTypeId: objectType.id, viewer, take: query.take, skip: query.skip });
    });
  });

  app.post("/records/:objectTypeName/:id/restore", async (req) => {
    const session = requireSession(req);
    const { objectTypeName, id } = req.params as { objectTypeName: string; id: string };
    const objectType = await withTenant(session.tenantId, (db) => getObjectTypeByName(db, session.tenantId, objectTypeName));
    await requireObjectAction(req, { objectTypeId: objectType.id, action: "delete", recordId: id });
    return withTenant(session.tenantId, (db) =>
      restoreRecord(db, { tenantId: session.tenantId, recordId: id, actorType: "USER", actorId: session.userId }),
    );
  });

  app.delete("/records/:objectTypeName/:id/purge", async (req, reply) => {
    const session = requireSession(req);
    const { objectTypeName, id } = req.params as { objectTypeName: string; id: string };
    const objectType = await withTenant(session.tenantId, (db) => getObjectTypeByName(db, session.tenantId, objectTypeName));
    await requireObjectAction(req, { objectTypeId: objectType.id, action: "delete", recordId: id });
    await withTenant(session.tenantId, (db) =>
      purgeRecord(db, { tenantId: session.tenantId, recordId: id, actorType: "USER", actorId: session.userId }),
    );
    return reply.code(204).send();
  });

  app.post("/records/:objectTypeName/bulk", async (req) => {
    const session = requireSession(req);
    const { objectTypeName } = req.params as { objectTypeName: string };
    const body = BulkActionBody.parse(req.body);
    const objectType = await withTenant(session.tenantId, (db) => getObjectTypeByName(db, session.tenantId, objectTypeName));

    // Same per-action guard as the single-record routes above - "update"
    // needs edit, "delete" needs delete. The other three actions (list
    // membership, sequence enrollment) go through their own single-record
    // service functions below, which already carry their own authorization
    // (just requireSession, same as their existing single-record routes) -
    // no object-type action check is added on top, for parity.
    //
    // Action-level scope (added 2026-12-15) can't be resolved once for the
    // whole batch the way the old boolean could - an OWN/TEAM-scoped user
    // might be allowed to edit/delete some of these records and not
    // others. So only NONE is rejected upfront here; ALL/OWN/TEAM fall
    // through to a per-record check inside the loop below.
    let properties: Record<string, unknown> | undefined;
    let editScope: Awaited<ReturnType<typeof resolveHumanObjectActionScope>> | undefined;
    let deleteScope: Awaited<ReturnType<typeof resolveHumanObjectActionScope>> | undefined;
    if (body.action === "update") {
      editScope = await resolveHumanObjectActionScope(req, { objectTypeId: objectType.id, action: "edit" });
      if (editScope === "NONE") throw new ForbiddenError("requires edit permission on this object type");
      properties = stripCalculatedProperties(objectType.properties, body.properties);
      await withTenant(session.tenantId, (db) =>
        assertFieldsEditable(db, {
          userId: session.userId,
          role: session.role,
          objectTypeId: objectType.id,
          properties: properties!,
          isTokenSession: !!req.tokenScopes,
        }),
      );
    } else if (body.action === "delete") {
      deleteScope = await resolveHumanObjectActionScope(req, { objectTypeId: objectType.id, action: "delete" });
      if (deleteScope === "NONE") throw new ForbiddenError("requires delete permission on this object type");
    }

    // Each record is processed independently (not one all-or-nothing
    // transaction - TenantDb has no $transaction, and a partial-success
    // batch is also just better UX: one bad row in a 200-record batch
    // shouldn't roll back the other 199).
    const results: { recordId: string; ok: boolean; error?: string }[] = [];
    for (const recordId of body.recordIds) {
      try {
        await withTenant(session.tenantId, async (db) => {
          switch (body.action) {
            case "update": {
              if (editScope !== "ALL") {
                const existing = await db.crmRecord.findFirstOrThrow({ where: { id: recordId, tenantId: session.tenantId } });
                const allowed = await recordMatchesScope(db, {
                  tenantId: session.tenantId,
                  userId: session.userId,
                  scope: editScope!,
                  record: { properties: existing.properties as Record<string, unknown>, visibleTeamId: existing.visibleTeamId },
                });
                if (!allowed) throw new ForbiddenError("no edit permission for this record");
              }
              await updateRecord(db, { tenantId: session.tenantId, recordId, properties: properties!, actorType: "USER", actorId: session.userId });
              break;
            }
            case "delete": {
              const viewer = await resolveRecordViewer(db, session);
              const existing = await getRecord(db, session.tenantId, recordId, viewer); // visibility-gated, throws if not visible
              if (deleteScope !== "ALL") {
                const allowed = await recordMatchesScope(db, {
                  tenantId: session.tenantId,
                  userId: session.userId,
                  scope: deleteScope!,
                  record: { properties: existing.properties as Record<string, unknown>, visibleTeamId: existing.visibleTeamId },
                });
                if (!allowed) throw new ForbiddenError("no delete permission for this record");
              }
              await deleteRecord(db, { tenantId: session.tenantId, recordId, actorType: "USER", actorId: session.userId });
              break;
            }
            case "add_to_list":
              await addToStaticList(db, { tenantId: session.tenantId, listId: body.listId, recordId, actorId: session.userId });
              break;
            case "remove_from_list":
              await removeFromStaticList(db, { tenantId: session.tenantId, listId: body.listId, recordId, actorId: session.userId });
              break;
            case "enroll_in_sequence":
              await enrollRecord(db, { tenantId: session.tenantId, sequenceId: body.sequenceId, recordId, actorType: "USER", actorId: session.userId });
              break;
          }
        });
        results.push({ recordId, ok: true });
      } catch (err) {
        results.push({ recordId, ok: false, error: err instanceof Error ? err.message : "Unknown error" });
      }
    }
    return { results };
  });
}
