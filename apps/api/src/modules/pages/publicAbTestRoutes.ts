import type { FastifyInstance } from "fastify";
import { brand } from "@nova/config";
import { withTenant } from "@nova/db";
import { getPublicAbTest, pickAbTestVariant, recordAbTestConversion } from "./abTestsService.js";
import { resolveThemeVars } from "./pagesService.js";
import { renderPageHtml } from "./pageRenderer.js";

/**
 * Public, unauthenticated A/B test serving - same /public/ prefix as
 * published pages, under its own /public/ab/ path so it's clearly
 * distinct from a plain page URL.
 */
export async function publicAbTestRoutes(app: FastifyInstance) {
  app.get("/public/ab/:tenantSlug/:testSlug", async (req, reply) => {
    const { tenantSlug, testSlug } = req.params as { tenantSlug: string; testSlug: string };
    const result = await getPublicAbTest(tenantSlug, testSlug);
    if (!result) return reply.code(404).send("Not found");

    const { variant, pageId, themeVars } = await withTenant(result.tenantId, async (db) => {
      const picked = await pickAbTestVariant(db, { tenantId: result.tenantId, test: result.test });
      const page = picked.variant === "a" ? result.test.variantAPage : result.test.variantBPage;
      const themeVars = await resolveThemeVars(db, result.tenantId, page);
      return { ...picked, themeVars };
    });
    const page = variant === "a" ? result.test.variantAPage : result.test.variantBPage;

    reply.type("text/html");
    return renderPageHtml(
      page,
      tenantSlug,
      {
        text: result.test.ctaText,
        // Absolute URL, not a relative path - renderPageHtml passes this
        // through safeUrl() (lib/html.ts), which only recognizes fully-
        // qualified http(s) URLs and silently falls back to "#" for
        // anything else (correct for tenant-authored button hrefs, but
        // this one is server-built and needs to actually work). Caught
        // live-verifying this feature: the button rendered as "#" before
        // this fix.
        href: `${brand.url}/public/ab/${encodeURIComponent(tenantSlug)}/${encodeURIComponent(testSlug)}/convert?variant=${variant}&page=${encodeURIComponent(pageId)}`,
      },
      themeVars,
      pageId,
    );
  });

  app.get("/public/ab/:tenantSlug/:testSlug/convert", async (req, reply) => {
    const { tenantSlug, testSlug } = req.params as { tenantSlug: string; testSlug: string };
    const { page: pageId } = req.query as { variant?: string; page?: string };
    const result = await getPublicAbTest(tenantSlug, testSlug);
    if (!result) return reply.code(404).send("Not found");

    // `page` must be one of this test's own two variant ids - never trust
    // the query param as an arbitrary page id to log against.
    const validPageId = pageId === result.test.variantAPageId || pageId === result.test.variantBPageId ? pageId : result.test.variantAPageId;
    await withTenant(result.tenantId, (db) => recordAbTestConversion(db, { tenantId: result.tenantId, pageId: validPageId }));

    return reply.redirect(result.test.ctaUrl);
  });
}
