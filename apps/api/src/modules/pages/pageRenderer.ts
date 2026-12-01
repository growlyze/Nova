import type { PageTheme } from "@prisma/client";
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

const THEME_VARS: Record<PageTheme, string> = {
  DEFAULT: "--nova-bg:#fff; --nova-fg:#1a1a1a; --nova-accent:#1a1a1a; --nova-accent-fg:#fff; --nova-font:system-ui, sans-serif;",
  DARK: "--nova-bg:#13151a; --nova-fg:#e8e8ec; --nova-accent:#6ea8fe; --nova-accent-fg:#0b0d12; --nova-font:system-ui, sans-serif;",
  BOLD: "--nova-bg:#fff; --nova-fg:#1a1a1a; --nova-accent:#ff4d2d; --nova-accent-fg:#fff; --nova-font:Georgia, serif;",
  MINIMAL: "--nova-bg:#fff; --nova-fg:#2a2a2a; --nova-accent:#2a2a2a; --nova-accent-fg:#fff; --nova-font:Helvetica, Arial, sans-serif;",
};

/** Exported so other content types sharing the exact same PageBlock shape
 * (BlogPost) reuse this one escaping/rendering path rather than a second
 * copy - see blogRenderer.ts. */
export function renderBlocksToHtml(blocks: unknown): string {
  const list = Array.isArray(blocks) ? (blocks as PageBlock[]) : [];
  return list.map(renderBlock).join("\n");
}

function renderBlock(block: PageBlock): string {
  switch (block.type) {
    case "heading": {
      const level = [1, 2, 3, 4].includes(Number(block.level)) ? Number(block.level) : 2;
      return `<h${level}>${escapeHtml(block.text)}</h${level}>`;
    }
    case "paragraph":
      return `<p>${escapeHtml(block.text)}</p>`;
    case "image":
      return `<img src="${safeUrl(block.url)}" alt="${escapeHtml(block.alt ?? "")}" style="max-width:100%;" />`;
    case "button":
      return `<p><a class="nova-page-button" href="${safeUrl(block.href)}">${escapeHtml(block.text)}</a></p>`;
    case "divider":
      return "<hr />";
    default:
      return "";
  }
}

export function renderPageHtml(
  page: { title: string; blocks: unknown; metaDescription?: string | null; theme?: PageTheme },
  extraCta?: { text: string; href: string },
): string {
  const body = renderBlocksToHtml(page.blocks);
  // A/B test variants get one automatically appended call-to-action
  // (abTestsService.ts) - not part of the tenant's own block content, so
  // it's rendered separately rather than injected into `blocks`.
  const ctaHtml = extraCta
    ? `\n<p><a class="nova-page-button" href="${safeUrl(extraCta.href)}">${escapeHtml(extraCta.text)}</a></p>`
    : "";
  const metaDescriptionHtml = page.metaDescription
    ? `\n<meta name="description" content="${escapeHtml(page.metaDescription)}" />`
    : "";
  const themeVars = THEME_VARS[page.theme ?? "DEFAULT"];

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
</style>
</head>
<body>
${body}${ctaHtml}
</body>
</html>`;
}
