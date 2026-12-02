import { brand } from "@nova/config";
import { escapeHtml } from "../../lib/html.js";
import { renderBlocksToHtml } from "../pages/pageRenderer.js";

function basePage(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 720px; margin: 2rem auto; padding: 0 1rem; line-height: 1.6; color: #1a1a1a; }
  .blog-meta { color: #666; font-size: 0.9rem; margin-bottom: 1.5rem; }
  .blog-tags span { display: inline-block; background: #f0f0f0; border-radius: 4px; padding: 0.1rem 0.5rem; margin-right: 0.3rem; font-size: 0.8rem; }
  .blog-list-item { margin-bottom: 1.5rem; padding-bottom: 1.5rem; border-bottom: 1px solid #eee; }
  a { color: #1a1a1a; }
</style>
</head>
<body>
${body}
</body>
</html>`;
}

interface BlogPostLike {
  slug: string;
  title: string;
  authorName: string | null;
  tags: string[];
  blocks: unknown;
  publishedAt: Date | null;
}

export function renderBlogPostHtml(post: BlogPostLike, tenantSlug: string): string {
  const metaBits = [post.authorName, post.publishedAt ? post.publishedAt.toISOString().slice(0, 10) : null].filter(Boolean);
  const meta = metaBits.length > 0 ? `<p class="blog-meta">${escapeHtml(metaBits.join(" · "))}</p>` : "";
  const tags = post.tags.length > 0 ? `<p class="blog-tags">${post.tags.map((t) => `<span>${escapeHtml(t)}</span>`).join("")}</p>` : "";
  const body = renderBlocksToHtml(post.blocks, tenantSlug);

  return basePage(post.title, `<h1>${escapeHtml(post.title)}</h1>${meta}${tags}${body}`);
}

export function renderBlogListingHtml(tenantSlug: string, posts: BlogPostLike[]): string {
  if (posts.length === 0) {
    return basePage("Blog", "<h1>Blog</h1><p>No posts published yet.</p>");
  }
  const items = posts
    .map(
      (p) => `<div class="blog-list-item">
<h2><a href="/public/blog/${encodeURIComponent(tenantSlug)}/${encodeURIComponent(p.slug)}">${escapeHtml(p.title)}</a></h2>
<p class="blog-meta">${escapeHtml([p.authorName, p.publishedAt ? p.publishedAt.toISOString().slice(0, 10) : null].filter(Boolean).join(" · "))}</p>
</div>`,
    )
    .join("\n");
  return basePage("Blog", `<h1>Blog</h1>${items}`);
}

/** Plain XML, escaped the same way every other tenant-authored value is in
 * this app - an RSS reader is just another "public" consumer, no special
 * trust. Deliberately not `...tenantSlug.xml` for the same find-my-way
 * route-param-capture reason as the sitemap route - see
 * publicPagesRoutes.ts. */
export function renderBlogRssXml(params: { tenantName: string; tenantSlug: string; posts: BlogPostLike[] }): string {
  const items = params.posts
    .map((p) => {
      const url = `${brand.url}/public/blog/${encodeURIComponent(params.tenantSlug)}/${encodeURIComponent(p.slug)}`;
      const pubDate = (p.publishedAt ?? new Date()).toUTCString();
      return `  <item>
    <title>${escapeHtml(p.title)}</title>
    <link>${escapeHtml(url)}</link>
    <guid>${escapeHtml(url)}</guid>
    <pubDate>${pubDate}</pubDate>
  </item>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
<channel>
  <title>${escapeHtml(params.tenantName)} Blog</title>
  <link>${escapeHtml(`${brand.url}/public/blog/${params.tenantSlug}`)}</link>
  <description>${escapeHtml(params.tenantName)} blog feed</description>
${items}
</channel>
</rss>`;
}
