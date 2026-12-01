import { escapeHtml } from "../../lib/html.js";

function basePage(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 720px; margin: 2rem auto; padding: 0 1rem; line-height: 1.6; color: #1a1a1a; }
  a { color: #1a1a1a; }
  form { display: flex; gap: 0.5rem; margin-bottom: 1.5rem; }
  input[type=search] { flex: 1; padding: 0.5rem; border: 1px solid #ccc; border-radius: 6px; font: inherit; }
  button { font: inherit; padding: 0.5rem 1rem; border: none; border-radius: 6px; background: #1a1a1a; color: #fff; cursor: pointer; }
  ul.article-list { list-style: none; padding: 0; }
  ul.article-list li { padding: 0.6rem 0; border-bottom: 1px solid #eee; }
</style>
</head>
<body>
${body}
</body>
</html>`;
}

/** Plain text rendered as paragraphs, blank-line-separated - same
 * "no WYSIWYG yet" stance as pageRenderer.ts's typed blocks, just simpler
 * since a KB article is prose, not a sequence of distinct block types. */
function renderBody(body: string): string {
  return body
    .split(/\n\s*\n/)
    .map((para) => `<p>${escapeHtml(para).replace(/\n/g, "<br />")}</p>`)
    .join("\n");
}

export function renderArticleListHtml(params: { tenantSlug: string; query?: string; articles: { slug: string; title: string }[] }): string {
  const items = params.articles
    .map((a) => `<li><a href="/public/kb/${encodeURIComponent(params.tenantSlug)}/${encodeURIComponent(a.slug)}">${escapeHtml(a.title)}</a></li>`)
    .join("\n");

  return basePage(
    "Help center",
    `<h1>Help center</h1>
<form method="GET">
<input type="search" name="q" placeholder="Search articles..." value="${escapeHtml(params.query ?? "")}" />
<button type="submit">Search</button>
</form>
<ul class="article-list">
${items || "<li>No articles found.</li>"}
</ul>`,
  );
}

export function renderArticleHtml(params: { tenantSlug: string; article: { title: string; body: string } }): string {
  return basePage(
    params.article.title,
    `<p><a href="/public/kb/${encodeURIComponent(params.tenantSlug)}">&larr; Back to Help center</a></p>
<h1>${escapeHtml(params.article.title)}</h1>
${renderBody(params.article.body)}`,
  );
}
