import type { FastifyInstance } from "fastify";
import { withTenant } from "@nova/db";
import { getPublicDocumentShare, getPublicSalesDocument, recordDocumentView } from "./salesDocumentsService.js";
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

  /**
   * The per-recipient counterpart to the generic route above - see
   * salesDocumentsService.ts's createDocumentShare. A three-segment path
   * (:tenantSlug/share/:token) never collides with the two-segment route
   * above (Fastify's router matches by segment count+shape, not just
   * prefix), so both can coexist without ambiguity.
   */
  app.get("/public/documents/:tenantSlug/share/:token", async (req, reply) => {
    const { tenantSlug, token } = req.params as { tenantSlug: string; token: string };
    const result = await getPublicDocumentShare(tenantSlug, token);
    if (!result) return reply.code(404).send("Not found");

    withTenant(result.tenantId, (db) =>
      recordDocumentView(db, {
        tenantId: result.tenantId,
        documentId: result.doc.id,
        shareId: result.share.id,
        referrer: req.headers.referer ?? null,
      }),
    ).catch((err) => app.log.error({ err }, "document share view recording failed"));

    reply.type("text/html");
    return renderSalesDocumentHtml({ title: result.doc.title, fileUrl: result.doc.fileUrl });
  });
}
