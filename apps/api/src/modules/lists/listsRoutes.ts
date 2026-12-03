import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { resolveRecordViewer } from "../../lib/recordViewer.js";
import {
  addToStaticList,
  createList,
  deleteList,
  getListRecords,
  listLists,
  removeFromStaticList,
  updateListColumns,
} from "./listsService.js";
import { FilterConfigSchema } from "../../lib/conditionMatching.js";

const CreateListBody = z.object({
  objectTypeName: z.string().min(1),
  name: z.string().min(1),
  type: z.enum(["STATIC", "DYNAMIC"]),
  filterConfig: FilterConfigSchema.optional(),
  columns: z.array(z.string().min(1)).optional(),
});

const UpdateListColumnsBody = z.object({
  columns: z.array(z.string().min(1)).nullable(),
});

export async function listsRoutes(app: FastifyInstance) {
  app.get("/lists", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listLists(db, session.tenantId));
  });

  app.post("/lists", async (req, reply) => {
    const session = requireSession(req);
    const body = CreateListBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createList(db, {
        tenantId: session.tenantId,
        objectTypeName: body.objectTypeName,
        name: body.name,
        type: body.type,
        filterConfig: body.filterConfig,
        columns: body.columns,
        actorId: session.userId,
      }),
    );
    return reply.code(201).send(created);
  });

  app.patch("/lists/:listId/columns", async (req) => {
    const session = requireSession(req);
    const { listId } = req.params as { listId: string };
    const body = UpdateListColumnsBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      updateListColumns(db, { tenantId: session.tenantId, listId, columns: body.columns }),
    );
  });

  app.delete("/lists/:listId", async (req, reply) => {
    const session = requireSession(req);
    const { listId } = req.params as { listId: string };
    await withTenant(session.tenantId, (db) => deleteList(db, { tenantId: session.tenantId, listId }));
    return reply.code(204).send();
  });

  app.get("/lists/:listId/records", async (req) => {
    const session = requireSession(req);
    const { listId } = req.params as { listId: string };
    return withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      return getListRecords(db, { tenantId: session.tenantId, listId, viewer });
    });
  });

  app.post("/lists/:listId/members/:recordId", async (req, reply) => {
    const session = requireSession(req);
    const { listId, recordId } = req.params as { listId: string; recordId: string };
    const created = await withTenant(session.tenantId, (db) =>
      addToStaticList(db, { tenantId: session.tenantId, listId, recordId, actorId: session.userId }),
    );
    return reply.code(201).send(created);
  });

  app.delete("/lists/:listId/members/:recordId", async (req, reply) => {
    const session = requireSession(req);
    const { listId, recordId } = req.params as { listId: string; recordId: string };
    await withTenant(session.tenantId, (db) =>
      removeFromStaticList(db, { tenantId: session.tenantId, listId, recordId, actorId: session.userId }),
    );
    return reply.code(204).send();
  });
}
