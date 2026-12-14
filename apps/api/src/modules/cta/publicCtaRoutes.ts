import type { FastifyInstance } from "fastify";
import { withTenant } from "@nova/db";
import { safeUrl } from "../../lib/html.js";
import { getPublicCta, recordCtaEvent } from "./ctaService.js";
import { renderCtaHtml } from "./ctaRenderer.js";

/**
 * Public, unauthenticated CTA embed and click-tracking redirect -
 * registered under /public/, same prefix and auth-hook-skip reasoning as
 * publicLeadFormRoutes.ts. The embed itself is a plain `<a>` (no JS), so
 * it works dropped into any site via an <iframe>; the click goes through
 * this server first (recording a CtaEvent) before redirecting on to the
 * tenant's real targetUrl - the only way clicks get measured at all.
 */
export async function publicCtaRoutes(app: FastifyInstance) {
  app.get("/public/cta/:tenantSlug/:ctaId", async (req, reply) => {
    const { tenantSlug, ctaId } = req.params as { tenantSlug: string; ctaId: string };
    const result = await getPublicCta(tenantSlug, ctaId);
    if (!result) return reply.code(404).send("Not found");

    await withTenant(result.tenantId, (db) =>
      recordCtaEvent(db, { tenantId: result.tenantId, ctaId, referrer: req.headers.referer ?? null }),
    ).catch((err) => app.log.error({ err }, "cta view recording failed"));

    reply.type("text/html");
    return renderCtaHtml({ ctaName: result.cta.name, buttonText: result.cta.buttonText, clickUrl: `/public/cta/${tenantSlug}/${ctaId}/click` });
  });

  app.get("/public/cta/:tenantSlug/:ctaId/click", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req, reply) => {
    const { tenantSlug, ctaId } = req.params as { tenantSlug: string; ctaId: string };
    const result = await getPublicCta(tenantSlug, ctaId);
    if (!result) return reply.code(404).send("Not found");

    await withTenant(result.tenantId, (db) =>
      recordCtaEvent(db, { tenantId: result.tenantId, ctaId, isClick: true, referrer: req.headers.referer ?? null }),
    ).catch((err) => app.log.error({ err }, "cta click recording failed"));

    // Defensive re-check, not just at creation time (createCta already
    // rejects a non-http(s) targetUrl) - a redirect route is exactly the
    // kind of place a stored value should never be trusted blind.
    const destination = safeUrl(result.cta.targetUrl);
    if (destination === "#") return reply.code(500).send("This CTA's destination is misconfigured.");
    return reply.redirect(destination);
  });
}
