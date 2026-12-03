import type { PageBlockDto } from "./api.js";

export interface SeoRecommendation {
  severity: "error" | "warning" | "info";
  message: string;
}

// "dynamic" blocks (added 2026-12-02) only recurse into fallbackBlocks, not
// matchBlocks - fallbackBlocks is what a search crawler (and any visitor
// with no identity yet) actually sees, since the match variant only ever
// appears via the client-side swap script (pageRenderer.ts). Counting
// matchBlocks here would recommend fixes for content search engines never
// index in the first place.
function hasHeading(blocks: PageBlockDto[]): boolean {
  return blocks.some((b) => {
    if (b.type === "heading") return true;
    if (b.type === "columns") return b.columns.some(hasHeading);
    if (b.type === "dynamic") return hasHeading(b.fallbackBlocks);
    return false;
  });
}

function countImagesMissingAlt(blocks: PageBlockDto[]): number {
  let count = 0;
  for (const b of blocks) {
    if (b.type === "image" && !b.alt?.trim()) count += 1;
    if (b.type === "columns") for (const col of b.columns) count += countImagesMissingAlt(col);
    if (b.type === "dynamic") count += countImagesMissingAlt(b.fallbackBlocks);
  }
  return count;
}

function countDeadButtons(blocks: PageBlockDto[]): number {
  let count = 0;
  for (const b of blocks) {
    if (b.type === "button" && !b.href?.trim()) count += 1;
    if (b.type === "columns") for (const col of b.columns) count += countDeadButtons(col);
    if (b.type === "dynamic") count += countDeadButtons(b.fallbackBlocks);
  }
  return count;
}

/**
 * Pure and client-side - no save or round-trip needed, same "live-computed,
 * never cached" philosophy as every report in this app (ObjectWorkspace's
 * rollups, pagesService.ts's getPageAnalytics, etc.). Recomputes on every
 * keystroke in Pages.tsx/Blog.tsx's editor.
 *
 * `metaDescription === undefined` (as opposed to `null`/`""`) means the
 * underlying object has no meta-description FIELD at all - BlogPost has no
 * `metaDescription` column (confirmed in schema.prisma; LandingPage does).
 * Skip that check entirely in that case rather than recommending something
 * there's no field in the editor to act on.
 */
export function computeSeoRecommendations(page: {
  title: string;
  metaDescription?: string | null;
  blocks: PageBlockDto[];
}): SeoRecommendation[] {
  const out: SeoRecommendation[] = [];
  const title = page.title.trim();

  if (!title) {
    out.push({ severity: "error", message: "Title is empty - search engines need one to show your page." });
  } else if (title.length < 20) {
    out.push({ severity: "warning", message: `Title is only ${title.length} characters - aim for 20-60.` });
  } else if (title.length > 60) {
    out.push({ severity: "warning", message: `Title is ${title.length} characters - search results truncate past ~60.` });
  }

  if (page.metaDescription !== undefined) {
    const meta = (page.metaDescription ?? "").trim();
    if (!meta) {
      out.push({ severity: "warning", message: "No meta description - search engines will generate one for you, often poorly." });
    } else if (meta.length < 50) {
      out.push({ severity: "info", message: `Meta description is only ${meta.length} characters - aim for 50-160.` });
    } else if (meta.length > 160) {
      out.push({ severity: "warning", message: `Meta description is ${meta.length} characters - search results truncate past ~160.` });
    }
  }

  if (!hasHeading(page.blocks)) {
    out.push({ severity: "warning", message: "No heading block - add one so the page has a clear H1." });
  }

  const missingAlt = countImagesMissingAlt(page.blocks);
  if (missingAlt > 0) {
    out.push({ severity: "warning", message: `${missingAlt} image${missingAlt > 1 ? "s" : ""} missing alt text.` });
  }

  const deadButtons = countDeadButtons(page.blocks);
  if (deadButtons > 0) {
    out.push({ severity: "error", message: `${deadButtons} button${deadButtons > 1 ? "s" : ""} with no link URL.` });
  }

  return out;
}
