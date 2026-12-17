import type { FastifyInstance } from "fastify";
import { withTenant } from "@nova/db";
import { getPublicQuote, setQuoteStatus } from "./quotesService.js";
import { ValidationError } from "../records/recordsService.js";
import { renderQuotePageHtml, renderQuoteResponseHtml } from "./quotePageRenderer.js";
import { generateQuotePdf } from "./quotePdf.js";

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

  // Quote PDF export (added 2026-12-17, see docs/ARCHITECTURE.md -> "Quote
  // PDF export") - same no-ownership-check trust model as the quote view
  // itself above (the quote id is the secret).
  app.get("/public/quotes/:tenantSlug/:quoteId/pdf", async (req, reply) => {
    const { tenantSlug, quoteId } = req.params as { tenantSlug: string; quoteId: string };
    const result = await getPublicQuote(tenantSlug, quoteId);
    if (!result) return reply.code(404).send("Not found");

    const pdf = await generateQuotePdf({ quote: result.quote, lineItems: result.lineItems });
    return reply.header("content-type", "application/pdf").header("content-disposition", `attachment; filename="quote.pdf"`).send(pdf);
  });

  app.post(
    "/public/quotes/:tenantSlug/:quoteId/respond",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { tenantSlug, quoteId } = req.params as { tenantSlug: string; quoteId: string };
      const result = await getPublicQuote(tenantSlug, quoteId);
      if (!result) return reply.code(404).send("Not found");

      const body = (req.body ?? {}) as Record<string, string | undefined> & {
        action?: string;
        signedByName?: string;
        signatureDataUrl?: string;
      };
      const status = body.action === "accept" ? "accepted" : body.action === "decline" ? "declined" : null;
      reply.type("text/html");
      if (!status) {
        return reply.code(400).send(renderQuoteResponseHtml({ title: "Quote", message: "Invalid response." }));
      }

      // Customer-selectable optional line items (added 2026-12-17, see
      // docs/ARCHITECTURE.md -> "Customer-selectable optional line
      // items") - the page renders one `keepItem_<id>` checkbox per
      // optional line item (quotePageRenderer.ts); a present, truthy key
      // means the visitor left it checked. Only meaningful on accept.
      const keptOptionalLineItemIds =
        status === "accepted"
          ? result.lineItems
              .filter((li) => (li.properties as Record<string, unknown>).is_optional === true && body[`keepItem_${li.id}`])
              .map((li) => li.id)
          : undefined;

      try {
        await withTenant(result.tenantId, (db) =>
          setQuoteStatus(db, {
            tenantId: result.tenantId,
            quoteId,
            status,
            signedByName: body.signedByName,
            signatureDataUrl: body.signatureDataUrl,
            keptOptionalLineItemIds,
            actorType: "SYSTEM",
            actorId: `quote_response:${quoteId}`,
          }),
        );
      } catch (err) {
        // Same "re-render the same HTML flow with a message" pattern as
        // publicBookingPageRoutes.ts - a ValidationError propagating to
        // server.ts's generic handler would otherwise serve a visitor raw
        // JSON in place of this page.
        const message = err instanceof ValidationError ? err.message : "Something went wrong recording your response. Please try again.";
        return reply.code(400).send(renderQuoteResponseHtml({ title: result.quote.primaryLabel ?? "Quote", message }));
      }

      return renderQuoteResponseHtml({
        title: result.quote.primaryLabel ?? "Quote",
        message: status === "accepted" ? "Thanks - this quote has been accepted." : "This quote has been marked as declined.",
      });
    },
  );
}
