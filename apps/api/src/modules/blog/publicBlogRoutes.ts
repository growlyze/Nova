import type { FastifyInstance } from "fastify";
import { prisma } from "@nova/db";
import { getPublishedPostBySlug, listPublishedPosts } from "./blogService.js";
import { renderBlogListingHtml, renderBlogPostHtml, renderBlogRssXml } from "./blogRenderer.js";

/**
 * Public, unauthenticated blog serving - same tenant-by-slug pattern as
 * every other /public/ route. A draft post is invisible to both the
 * listing and a visitor guessing its slug directly, same as Pages/
 * Knowledge Base.
 */
export async function publicBlogRoutes(app: FastifyInstance) {
  app.get("/public/blog/:tenantSlug", async (req, reply) => {
    const { tenantSlug } = req.params as { tenantSlug: string };
    const tenant = await prisma.tenant.findUnique({ where: { slug: tenantSlug } });
    if (!tenant) return reply.code(404).send("Not found");

    const posts = await listPublishedPosts(tenant.id);
    reply.type("text/html");
    return renderBlogListingHtml(tenantSlug, posts);
  });

  // Deliberately /public/blog/:tenantSlug/rss, not "...rss.xml" - same
  // find-my-way param-capture reasoning as /public/sitemap/:tenantSlug.
  app.get("/public/blog/:tenantSlug/rss", async (req, reply) => {
    const { tenantSlug } = req.params as { tenantSlug: string };
    const tenant = await prisma.tenant.findUnique({ where: { slug: tenantSlug } });
    if (!tenant) return reply.code(404).send("Not found");

    const posts = await listPublishedPosts(tenant.id);
    reply.type("application/rss+xml");
    return renderBlogRssXml({ tenantName: tenant.name, tenantSlug, posts });
  });

  app.get("/public/blog/:tenantSlug/:postSlug", async (req, reply) => {
    const { tenantSlug, postSlug } = req.params as { tenantSlug: string; postSlug: string };
    const tenant = await prisma.tenant.findUnique({ where: { slug: tenantSlug } });
    if (!tenant) return reply.code(404).send("Not found");

    const post = await getPublishedPostBySlug(tenant.id, postSlug);
    if (!post) return reply.code(404).send("Not found");

    reply.type("text/html");
    return renderBlogPostHtml(post, tenantSlug);
  });
}
