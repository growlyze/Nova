import type { FastifyInstance } from "fastify";
import { withTenant } from "@nova/db";
import { getPublicQuote, setQuoteStatus } from "./quotesService.js";
import { renderQuotePageHtml, renderQuoteResponseHtml } from "./quotePageRenderer.js";

/**
 * Shareable, unauthenticated quote view - same /public/ prefix, tenant-by-
 * slug pattern, and no-JS plain <form> response actions as lead forms/
 * booking pages. Registers its own urlencoded-body parser scoped to this
 * file for the same reason those do.
 */
export async function publicQuoteRoutes(app: FastifyInstance) {
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_req, body, done) => {
    try {
      done(null, Object.fromEntries(new URLSearchParams(body as string)));
    } catch (err) {
      done(err as Error, undefined);
    }
  });

  app.get("/public/quotes/:tenantSlug/:quoteId", async (req, reply) => {
    const { tenantSlug, quoteId } = req.params as { tenantSlug: string; quoteId: string };
    const result = await getPublicQuote(tenantSlug, quoteId);
    if (!result) return reply.code(404).send("Not found");

    reply.type("text/html");
    return renderQuotePageHtml({ tenantSlug, quoteId, quote: result.quote, lineItems: result.lineItems });
  });

  app.post(
    "/public/quotes/:tenantSlug/:quoteId/respond",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { tenantSlug, quoteId } = req.params as { tenantSlug: string; quoteId: string };
      const result = await getPublicQuote(tenantSlug, quoteId);
      if (!result) return reply.code(404).send("Not found");

      const body = (req.body ?? {}) as { action?: string };
      const status = body.action === "accept" ? "accepted" : body.action === "decline" ? "declined" : null;
      reply.type("text/html");
      if (!status) {
        return reply.code(400).send(renderQuoteResponseHtml({ title: "Quote", message: "Invalid response." }));
      }

      await withTenant(result.tenantId, (db) =>
        setQuoteStatus(db, {
          tenantId: result.tenantId,
          quoteId,
          status,
          actorType: "SYSTEM",
          actorId: `quote_response:${quoteId}`,
        }),
      );
      return renderQuoteResponseHtml({
        title: result.quote.primaryLabel ?? "Quote",
        message: status === "accepted" ? "Thanks - this quote has been accepted." : "This quote has been marked as declined.",
      });
    },
  );
}
