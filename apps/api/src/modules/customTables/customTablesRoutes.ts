import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { addRow, createCustomTable, deleteCustomTable, deleteRow, listCustomTables, listRows, updateRow } from "./customTablesService.js";

const ColumnDef = z.object({ name: z.string().min(1), label: z.string().min(1) });
const CreateTableBody = z.object({ label: z.string().min(1), columns: z.array(ColumnDef).min(1) });
const RowBody = z.object({ data: z.record(z.string(), z.unknown()) });

export async function customTablesRoutes(app: FastifyInstance) {
  app.get("/custom-tables", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listCustomTables(db, session.tenantId));
  });

  app.post("/custom-tables", async (req, reply) => {
    const session = requireSession(req);
    const body = CreateTableBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createCustomTable(db, { tenantId: session.tenantId, label: body.label, columns: body.columns, actorId: session.userId }),
    );
    return reply.code(201).send(created);
  });

  app.delete("/custom-tables/:tableId", async (req, reply) => {
    const session = requireSession(req);
    const { tableId } = req.params as { tableId: string };
    await withTenant(session.tenantId, (db) => deleteCustomTable(db, { tenantId: session.tenantId, tableId, actorId: session.userId }));
    return reply.code(204).send();
  });

  app.get("/custom-tables/:tableId/rows", async (req) => {
    const session = requireSession(req);
    const { tableId } = req.params as { tableId: string };
    return withTenant(session.tenantId, (db) => listRows(db, { tenantId: session.tenantId, tableId }));
  });

  app.post("/custom-tables/:tableId/rows", async (req, reply) => {
    const session = requireSession(req);
    const { tableId } = req.params as { tableId: string };
    const body = RowBody.parse(req.body);
    const row = await withTenant(session.tenantId, (db) =>
      addRow(db, { tenantId: session.tenantId, tableId, data: body.data, actorId: session.userId }),
    );
    return reply.code(201).send(row);
  });

  app.patch("/custom-tables/:tableId/rows/:rowId", async (req) => {
    const session = requireSession(req);
    const { tableId, rowId } = req.params as { tableId: string; rowId: string };
    const body = RowBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      updateRow(db, { tenantId: session.tenantId, tableId, rowId, data: body.data, actorId: session.userId }),
    );
  });

  app.delete("/custom-tables/:tableId/rows/:rowId", async (req, reply) => {
    const session = requireSession(req);
    const { tableId, rowId } = req.params as { tableId: string; rowId: string };
    await withTenant(session.tenantId, (db) => deleteRow(db, { tenantId: session.tenantId, tableId, rowId, actorId: session.userId }));
    return reply.code(204).send();
  });
}
