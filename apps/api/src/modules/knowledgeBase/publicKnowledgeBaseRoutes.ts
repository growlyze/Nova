import type { FastifyInstance } from "fastify";
import { prisma, withTenant } from "@nova/db";
import { getPublishedArticleBySlug, searchPublishedArticles } from "./knowledgeBaseService.js";
import { renderArticleHtml, renderArticleListHtml } from "./knowledgeBaseRenderer.js";

/**
 * Public, unauthenticated help center - same /public/ prefix and
 * tenant-by-slug pattern as published pages. getPublishedArticleBySlug
 * only ever returns PUBLISHED articles, so a draft is invisible even to a
 * visitor who guesses its slug.
 */
export async function publicKnowledgeBaseRoutes(app: FastifyInstance) {
  app.get("/public/kb/:tenantSlug", async (req, reply) => {
    const { tenantSlug } = req.params as { tenantSlug: string };
    const { q } = req.query as { q?: string };

    const tenant = await prisma.tenant.findUnique({ where: { slug: tenantSlug } });
    if (!tenant) return reply.code(404).send("Not found");

    const articles = await withTenant(tenant.id, (db) => searchPublishedArticles(db, tenant.id, q));
    reply.type("text/html");
    return renderArticleListHtml({ tenantSlug, query: q, articles });
  });

  app.get("/public/kb/:tenantSlug/:slug", async (req, reply) => {
    const { tenantSlug, slug } = req.params as { tenantSlug: string; slug: string };

    const tenant = await prisma.tenant.findUnique({ where: { slug: tenantSlug } });
    if (!tenant) return reply.code(404).send("Not found");

    const article = await withTenant(tenant.id, (db) => getPublishedArticleBySlug(db, tenant.id, slug));
    if (!article) return reply.code(404).send("Not found");

    reply.type("text/html");
    return renderArticleHtml({ tenantSlug, article });
  });
}
