import type { FastifyInstance } from "fastify";
import { withTenant } from "@nova/db";
import { getPublicSalesDocument, recordDocumentView } from "./salesDocumentsService.js";
import { renderSalesDocumentHtml } from "./salesDocumentRenderer.js";

export async function publicSalesDocumentRoutes(app: FastifyInstance) {
  app.get("/public/documents/:tenantSlug/:documentId", async (req, reply) => {
    const { tenantSlug, documentId } = req.params as { tenantSlug: string; documentId: string };
    const result = await getPublicSalesDocument(tenantSlug, documentId);
    if (!result) return reply.code(404).send("Not found");

    // Best-effort - never blocks or fails the render if it errors.
    withTenant(result.tenantId, (db) =>
      recordDocumentView(db, { tenantId: result.tenantId, documentId, referrer: req.headers.referer ?? null }),
    ).catch((err) => app.log.error({ err }, "document view recording failed"));

    reply.type("text/html");
    return renderSalesDocumentHtml({ title: result.doc.title, fileUrl: result.doc.fileUrl });
  });
}
