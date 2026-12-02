import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import {
  createDocumentShare,
  createSalesDocument,
  deleteSalesDocument,
  getSalesDocumentAnalytics,
  listDocumentShares,
  listSalesDocuments,
} from "./salesDocumentsService.js";

export async function salesDocumentsRoutes(app: FastifyInstance) {
  app.get("/sales-documents", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listSalesDocuments(db, session.tenantId));
  });

  app.post("/sales-documents", async (req, reply) => {
    const session = requireSession(req);
    const body = z.object({ title: z.string().min(1), fileUrl: z.string().min(1) }).parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createSalesDocument(db, { tenantId: session.tenantId, ...body, actorId: session.userId }),
    );
    return reply.code(201).send(created);
  });

  app.get("/sales-documents/:documentId/analytics", async (req) => {
    const session = requireSession(req);
    const { documentId } = req.params as { documentId: string };
    return withTenant(session.tenantId, (db) => getSalesDocumentAnalytics(db, session.tenantId, documentId));
  });

  app.delete("/sales-documents/:documentId", async (req, reply) => {
    const session = requireSession(req);
    const { documentId } = req.params as { documentId: string };
    await withTenant(session.tenantId, (db) => deleteSalesDocument(db, session.tenantId, documentId));
    return reply.code(204).send();
  });

  app.get("/sales-documents/:documentId/shares", async (req) => {
    const session = requireSession(req);
    const { documentId } = req.params as { documentId: string };
    return withTenant(session.tenantId, (db) => listDocumentShares(db, session.tenantId, documentId));
  });

  app.post("/sales-documents/:documentId/shares", async (req, reply) => {
    const session = requireSession(req);
    const { documentId } = req.params as { documentId: string };
    const body = z.object({ recordId: z.string().uuid() }).parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createDocumentShare(db, { tenantId: session.tenantId, documentId, recordId: body.recordId, createdBy: session.userId }),
    );
    return reply.code(201).send(created);
  });
}
