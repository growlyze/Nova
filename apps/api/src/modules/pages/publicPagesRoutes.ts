import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { brand } from "@nova/config";
import { prisma, withTenant } from "@nova/db";
import { CONDITION_OPERATORS } from "../../lib/conditionMatching.js";
import { safeUrl } from "../../lib/html.js";
import {
  evaluateDynamicContentConditions,
  getPublishedPageById,
  getPublishedPageBySlug,
  listPublishedPageSlugs,
  recordPageView,
  resolveThemeVars,
} from "./pagesService.js";
import { renderPageHtml } from "./pageRenderer.js";

const DynamicContentBodySchema = z.object({
  visitorId: z.string().min(1),
  blocks: z
    .array(
      z.object({
        id: z.string().min(1),
        condition: z.object({
          property: z.string().min(1),
          operator: z.enum(CONDITION_OPERATORS),
          value: z.unknown().optional(),
        }),
      }),
    )
    .max(20),
});

/**
 * Public, unauthenticated page serving - registered under /public/, the one
 * prefix the auth hook deliberately skips (see plugins/auth.ts). No session,
 * so tenant scoping starts from the tenant's own slug (looked up directly,
 * same as signup/login do) rather than a JWT. getPublishedPageBySlug only
 * ever returns PUBLISHED pages, so a draft is invisible even to a visitor
 * who guesses its slug.
 */
export async function publicPagesRoutes(app: FastifyInstance) {
  app.get("/public/pages/:tenantSlug/:pageSlug", async (req, reply) => {
    const { tenantSlug, pageSlug } = req.params as { tenantSlug: string; pageSlug: string };

    const tenant = await prisma.tenant.findUnique({ where: { slug: tenantSlug } });
    if (!tenant) return reply.code(404).send("Not found");

    const page = await withTenant(tenant.id, (db) => getPublishedPageBySlug(db, tenant.id, pageSlug));
    if (!page) return reply.code(404).send("Not found");

    const query = req.query as { utm_source?: string; utm_medium?: string; utm_campaign?: string };
    // Best-effort - never blocks or fails the render if it errors.
    withTenant(tenant.id, (db) =>
      recordPageView(db, {
        tenantId: tenant.id,
        pageId: page.id,
        referrer: req.headers.referer ?? null,
        utmSource: query.utm_source ?? null,
        utmMedium: query.utm_medium ?? null,
        utmCampaign: query.utm_campaign ?? null,
      }),
    ).catch((err) => app.log.error({ err }, "page view recording failed"));

    const themeVars = await withTenant(tenant.id, (db) => resolveThemeVars(db, tenant.id, page));

    reply.type("text/html");
    return renderPageHtml(page, tenantSlug, undefined, themeVars, page.id);
  });

  // Landing page click tracking (added 2026-12-19, see
  // docs/ARCHITECTURE.md -> "Landing page click tracking") - every
  // "button" block's href is rewritten by pageRenderer.ts's
  // clickTrackingUrl to point here first; records a click PageView row,
  // then redirects on to the real destination. Same "record then
  // redirect" shape as publicCtaRoutes.ts's CTA click route, including
  // re-validating the destination server-side rather than trusting the
  // query param blind (it round-tripped through a visitor's browser).
  app.get("/public/pages/:tenantSlug/:pageId/click", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req, reply) => {
    const { tenantSlug, pageId } = req.params as { tenantSlug: string; pageId: string };
    const { to } = req.query as { to?: string };

    const tenant = await prisma.tenant.findUnique({ where: { slug: tenantSlug } });
    if (!tenant) return reply.code(404).send("Not found");

    const page = await withTenant(tenant.id, (db) => getPublishedPageById(db, tenant.id, pageId));
    if (!page) return reply.code(404).send("Not found");

    const destination = safeUrl(to ?? "#");
    await withTenant(tenant.id, (db) =>
      recordPageView(db, { tenantId: tenant.id, pageId, isClick: true, clickTarget: destination, referrer: req.headers.referer ?? null }),
    ).catch((err) => app.log.error({ err }, "page click recording failed"));

    if (destination === "#") return reply.code(500).send("This button's destination is misconfigured.");
    return reply.redirect(destination);
  });

  // Backs the inline swap script renderPageHtml appends for pages with at
  // least one "dynamic" block (see pageRenderer.ts) - evaluates each
  // {id, condition} pair against this visitor's linked record and returns
  // only booleans, never actual property values (see
  // evaluateDynamicContentConditions's doc comment for why).
  app.post("/public/pages/:tenantSlug/dynamic-content", async (req, reply) => {
    const { tenantSlug } = req.params as { tenantSlug: string };
    const parsed = DynamicContentBodySchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid request body" });

    const tenant = await prisma.tenant.findUnique({ where: { slug: tenantSlug } });
    if (!tenant) return reply.code(404).send("Not found");

    const results = await withTenant(tenant.id, (db) =>
      evaluateDynamicContentConditions(db, {
        tenantId: tenant.id,
        visitorToken: parsed.data.visitorId,
        blocks: parsed.data.blocks,
      }),
    );
    return results;
  });

  // Basic SEO: one sitemap/robots.txt per tenant, listing only its own
  // published pages. No priority/change-frequency hints, no image
  // sitemap - the minimum a search engine actually needs to find and
  // index what's public.
  // Deliberately /public/sitemap/:tenantSlug, not "...:tenantSlug.xml" -
  // Fastify's router (find-my-way) treats a param as capturing the whole
  // path segment, so a literal ".xml" suffix glued onto the param itself
  // would just become part of the captured value, not a separate static
  // suffix the router matches on. A sitemap URL's content type/body
  // matter to search engines, not its literal file extension (Google's
  // own docs confirm this), so this works regardless of the URL shape.
  app.get("/public/sitemap/:tenantSlug", async (req, reply) => {
    const { tenantSlug } = req.params as { tenantSlug: string };
    const tenant = await prisma.tenant.findUnique({ where: { slug: tenantSlug } });
    if (!tenant) return reply.code(404).send("Not found");

    const pages = await withTenant(tenant.id, (db) => listPublishedPageSlugs(db, tenant.id));
    const urls = pages
      .map(
        (p) =>
          `<url><loc>${brand.url}/public/pages/${tenantSlug}/${p.slug}</loc><lastmod>${p.updatedAt.toISOString()}</lastmod></url>`,
      )
      .join("\n");

    reply.type("application/xml");
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>`;
  });

  app.get("/public/robots/:tenantSlug", async (req, reply) => {
    const { tenantSlug } = req.params as { tenantSlug: string };
    reply.type("text/plain");
    return `User-agent: *\nAllow: /public/pages/${tenantSlug}/\nSitemap: ${brand.url}/public/sitemap/${tenantSlug}\n`;
  });
}
