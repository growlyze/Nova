import type { PageTheme } from "@prisma/client";
import { brand } from "@nova/config";
import type { PageBlock } from "./pagesService.js";
import { escapeHtml, safeUrl } from "../../lib/html.js";

/**
 * Renders a page's blocks to plain HTML for public serving. This is the
 * entire "CMS" on the render side - no templating language, no uploadable
 * CSS. Content here is tenant-authored but served to anonymous members of
 * the public, so every value is escaped and every URL is scheme-checked
 * before it reaches the page (see lib/html.ts) - this is the actual trust
 * boundary (a Nova user could otherwise plant script/javascript: content a
 * site visitor's browser would execute).
 *
 * `theme` (added 2026-11-30) is a small, fixed set of CSS presets - plain
 * CSS custom properties swapped by enum value, never tenant-authored CSS,
 * so it can't widen that trust boundary.
 */

export const THEME_VARS: Record<PageTheme, string> = {
  DEFAULT: "--nova-bg:#fff; --nova-fg:#1a1a1a; --nova-accent:#1a1a1a; --nova-accent-fg:#fff; --nova-font:system-ui, sans-serif;",
  DARK: "--nova-bg:#13151a; --nova-fg:#e8e8ec; --nova-accent:#6ea8fe; --nova-accent-fg:#0b0d12; --nova-font:system-ui, sans-serif;",
  BOLD: "--nova-bg:#fff; --nova-fg:#1a1a1a; --nova-accent:#ff4d2d; --nova-accent-fg:#fff; --nova-font:Georgia, serif;",
  MINIMAL: "--nova-bg:#fff; --nova-fg:#2a2a2a; --nova-accent:#2a2a2a; --nova-accent-fg:#fff; --nova-font:Helvetica, Arial, sans-serif;",
};

/** Exported so other content types sharing the exact same PageBlock shape
 * (BlogPost) reuse this one escaping/rendering path rather than a second
 * copy - see blogRenderer.ts. `tenantSlug` is only used by "form"/"video"
 * blocks (added 2026-12-02), which embed a public Nova form/video page by
 * URL - every other block type ignores it, so callers that never use
 * those two block types (none currently do) could in principle pass "".
 * Does NOT emit the client-side swap script for "dynamic" blocks (that's
 * renderPageHtml-only, below) - a blog post's dynamic block therefore
 * renders only its fallback content, server-side; see
 * renderBlocksToHtmlWithDynamic for the variant that also collects the
 * {id, condition} pairs the swap script needs. `pageId` (added 2026-12-19)
 * drives button-click tracking (see clickTrackingUrl below) - omitted by
 * blogRenderer.ts, since click tracking is a landing-page-only feature;
 * a "button" block renders its raw href when pageId is absent. */
export function renderBlocksToHtml(blocks: unknown, tenantSlug: string, pageId?: string): string {
  const list = Array.isArray(blocks) ? (blocks as PageBlock[]) : [];
  return list.map((b) => renderBlock(b, tenantSlug, { n: 0 }, undefined, pageId)).join("\n");
}

export interface DynamicBlockRef {
  id: string;
  condition: unknown;
}

/** Same rendering as renderBlocksToHtml, but also returns the {id,
 * condition} pairs needed to drive the client-side swap script - used only
 * by renderPageHtml (Pages, not Blog - see the client-side-swap limitation
 * noted on renderBlocksToHtml above). */
export function renderBlocksToHtmlWithDynamic(
  blocks: unknown,
  tenantSlug: string,
  pageId?: string,
): { html: string; dynamicBlocks: DynamicBlockRef[] } {
  const list = Array.isArray(blocks) ? (blocks as PageBlock[]) : [];
  const counter = { n: 0 };
  const dynamicBlocks: DynamicBlockRef[] = [];
  const html = list.map((b) => renderBlock(b, tenantSlug, counter, dynamicBlocks, pageId)).join("\n");
  return { html, dynamicBlocks };
}

/**
 * Landing page click tracking (added 2026-12-19, see docs/ARCHITECTURE.md
 * -> "Landing page click tracking") - grounded in a HubSpot Community
 * Ideas thread explicitly asking for click tracking on landing pages,
 * which HubSpot doesn't offer. Routes a button's real destination through
 * a server-side redirect (same "record then redirect" shape as
 * ctaService.ts's CTA click tracking) so the click actually gets counted
 * before the visitor leaves. `safeUrl` already guarantees `href` is a
 * real http(s) URL by the time this runs (or "#", which just round-trips
 * through the redirect harmlessly) - defense-in-depth re-validation
 * happens again server-side in the /click route itself, same posture as
 * publicCtaRoutes.ts.
 */
function clickTrackingUrl(tenantSlug: string, pageId: string, href: string): string {
  return `${brand.url}/public/pages/${encodeURIComponent(tenantSlug)}/${encodeURIComponent(pageId)}/click?to=${encodeURIComponent(href)}`;
}

/**
 * "columns" (added 2026-12-02) is the one layout block - a CSS grid row of
 * 2-3 columns, each an ordinary ordered list of the other, simpler block
 * types (never another "columns" block - see pagesService.ts's
 * validateBlocks). "html" is the one deliberate exception to this file's
 * "everything is escaped" rule (see the file-level doc comment): it's
 * still tenant-authored, same trust boundary as every other block, just
 * rendered as markup instead of text content - the same thing HubSpot's
 * own "Custom HTML module" does for its paying customers.
 *
 * "dynamic" (added 2026-12-02) renders its `fallbackBlocks` visibly (so the
 * page is complete and correct on first render, before any visitor identity
 * is known - see docs/ARCHITECTURE.md -> "Smart/dynamic content blocks" for
 * why a first render can never know the visitor) wrapped in a
 * data-nova-dynamic="<id>" div, and its `matchBlocks` into an inert
 * <template data-nova-dynamic-match="<id>">, so the inline swap script
 * renderPageHtml appends can swap the div's content in-place once the
 * server tells it the visitor's condition matched - no second page load.
 */
function renderBlock(
  block: PageBlock,
  tenantSlug: string,
  dynamicCounter: { n: number },
  dynamicBlocks?: DynamicBlockRef[],
  pageId?: string,
): string {
  switch (block.type) {
    case "heading": {
      const level = [1, 2, 3, 4].includes(Number(block.level)) ? Number(block.level) : 2;
      return `<h${level}>${escapeHtml(block.text)}</h${level}>`;
    }
    case "paragraph":
      return `<p>${escapeHtml(block.text)}</p>`;
    case "image":
      return `<img src="${safeUrl(block.url)}" alt="${escapeHtml(block.alt ?? "")}" style="max-width:100%;" />`;
    case "button": {
      const href = safeUrl(block.href);
      const trackedHref = pageId ? clickTrackingUrl(tenantSlug, pageId, href) : href;
      return `<p><a class="nova-page-button" href="${trackedHref}">${escapeHtml(block.text)}</a></p>`;
    }
    case "divider":
      return "<hr />";
    case "spacer": {
      const height = typeof block.height === "number" ? block.height : 40;
      return `<div style="height:${height}px" aria-hidden="true"></div>`;
    }
    case "html":
      return typeof block.html === "string" ? block.html : "";
    case "columns": {
      const columns = Array.isArray(block.columns) ? (block.columns as PageBlock[][]) : [];
      const cols = columns
        .map(
          (col) =>
            `<div class="nova-column">${col.map((b) => renderBlock(b, tenantSlug, dynamicCounter, dynamicBlocks, pageId)).join("\n")}</div>`,
        )
        .join("\n");
      return `<div class="nova-columns" style="--nova-column-count:${columns.length}">${cols}</div>`;
    }
    case "dynamic": {
      const id = `nova-dyn-${dynamicCounter.n++}`;
      dynamicBlocks?.push({ id, condition: block.condition });
      const fallbackBlocks = Array.isArray(block.fallbackBlocks) ? (block.fallbackBlocks as PageBlock[]) : [];
      const matchBlocks = Array.isArray(block.matchBlocks) ? (block.matchBlocks as PageBlock[]) : [];
      const fallbackHtml = fallbackBlocks.map((b) => renderBlock(b, tenantSlug, dynamicCounter, dynamicBlocks, pageId)).join("\n");
      const matchHtml = matchBlocks.map((b) => renderBlock(b, tenantSlug, dynamicCounter, dynamicBlocks, pageId)).join("\n");
      return `<div data-nova-dynamic="${id}">${fallbackHtml}</div><template data-nova-dynamic-match="${id}">${matchHtml}</template>`;
    }
    case "form":
      return typeof block.formId === "string" && block.formId
        ? `<iframe src="${brand.url}/public/forms/${encodeURIComponent(tenantSlug)}/${encodeURIComponent(block.formId)}" class="nova-embed nova-embed-form" frameborder="0"></iframe>`
        : "";
    case "video":
      return typeof block.videoId === "string" && block.videoId
        ? `<iframe src="${brand.url}/public/videos/${encodeURIComponent(tenantSlug)}/${encodeURIComponent(block.videoId)}" class="nova-embed nova-embed-video" frameborder="0" allowfullscreen></iframe>`
        : "";
    default:
      return "";
  }
}

/** Nova's own hosted pages don't otherwise embed the tracking script at all
 * (it's normally only for a tenant's own EXTERNAL site - see
 * trackingScript.ts) - but the dynamic-content swap needs a visitor id, so
 * when a page has at least one "dynamic" block, the tracking script tag is
 * added here, scoped to just that page. `</script>` is escaped inside the
 * JSON payload so a tenant-authored condition value can't break out of the
 * inline <script> tag. */
function renderDynamicContentScript(tenantSlug: string, dynamicBlocks: DynamicBlockRef[]): string {
  if (dynamicBlocks.length === 0) return "";
  const payload = JSON.stringify(dynamicBlocks).replace(/</g, "\\u003c");
  const endpoint = JSON.stringify(`${brand.url}/public/pages/${tenantSlug}/dynamic-content`);
  return `
<script src="${brand.url}/public/tracking/${encodeURIComponent(tenantSlug)}/t.js"></script>
<script>
(function () {
  var blocks = ${payload};
  var visitorId = (window.nova && window.nova.visitorId) || null;
  if (!visitorId) return;
  fetch(${endpoint}, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ visitorId: visitorId, blocks: blocks }),
  })
    .then(function (res) { return res.ok ? res.json() : {}; })
    .then(function (results) {
      Object.keys(results).forEach(function (id) {
        if (!results[id]) return;
        var target = document.querySelector('[data-nova-dynamic="' + id + '"]');
        var tpl = document.querySelector('template[data-nova-dynamic-match="' + id + '"]');
        if (target && tpl) target.innerHTML = tpl.innerHTML;
      });
    })
    .catch(function () {});
})();
</script>`;
}

export function renderPageHtml(
  page: { title: string; blocks: unknown; metaDescription?: string | null; theme?: PageTheme },
  tenantSlug: string,
  extraCta?: { text: string; href: string },
  // Pre-resolved by the caller (pagesService.ts's resolveThemeVars) when a
  // page has a custom theme - that lookup is async/DB-dependent, which this
  // function deliberately is not, so the resolution happens in the route
  // handler and the already-validated CSS string is just passed through
  // here. Falls back to the built-in enum lookup when omitted, so every
  // existing caller (pagesRoutes.ts preview, pageRenderer.test.ts) keeps
  // working unchanged.
  themeVarsOverride?: string,
  // Landing page click tracking (added 2026-12-19) - the real LandingPage
  // id this render is for, so "button" blocks route through
  // clickTrackingUrl. Optional (and last) so every pre-existing call site
  // that doesn't pass it keeps compiling; omitted, button hrefs render
  // untracked, same as before this feature existed.
  pageId?: string,
): string {
  const { html: body, dynamicBlocks } = renderBlocksToHtmlWithDynamic(page.blocks, tenantSlug, pageId);
  const dynamicScript = renderDynamicContentScript(tenantSlug, dynamicBlocks);
  // A/B test variants get one automatically appended call-to-action
  // (abTestsService.ts) - not part of the tenant's own block content, so
  // it's rendered separately rather than injected into `blocks`.
  // Deliberately NOT routed through clickTrackingUrl: its href is
  // already a server-built /convert redirect that records the A/B
  // conversion itself (publicAbTestRoutes.ts) - wrapping it in a second
  // redirect would just add an extra hop for no new information.
  const ctaHtml = extraCta
    ? `\n<p><a class="nova-page-button" href="${safeUrl(extraCta.href)}">${escapeHtml(extraCta.text)}</a></p>`
    : "";
  const metaDescriptionHtml = page.metaDescription
    ? `\n<meta name="description" content="${escapeHtml(page.metaDescription)}" />`
    : "";
  const themeVars = themeVarsOverride ?? THEME_VARS[page.theme ?? "DEFAULT"];

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(page.title)}</title>${metaDescriptionHtml}
<style>
  :root { ${themeVars} }
  body { font-family: var(--nova-font); max-width: 720px; margin: 2rem auto; padding: 0 1rem; line-height: 1.5; color: var(--nova-fg); background: var(--nova-bg); }
  img { border-radius: 8px; }
  .nova-page-button { display: inline-block; background: var(--nova-accent); color: var(--nova-accent-fg); padding: 0.6rem 1.2rem; border-radius: 6px; text-decoration: none; }
  hr { border: none; border-top: 1px solid color-mix(in srgb, var(--nova-fg) 20%, transparent); margin: 2rem 0; }
  .nova-columns { display: grid; grid-template-columns: repeat(var(--nova-column-count, 2), 1fr); gap: 2rem; align-items: start; }
  @media (max-width: 600px) { .nova-columns { grid-template-columns: 1fr; } }
  .nova-embed { display: block; width: 100%; border: none; }
  .nova-embed-form { height: 480px; }
  .nova-embed-video { height: 400px; aspect-ratio: 16 / 9; }
</style>
</head>
<body>
${body}${ctaHtml}${dynamicScript}
</body>
</html>`;
}
