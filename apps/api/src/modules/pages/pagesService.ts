import type { TenantDb } from "@nova/db";
import type { ActorType, PageTheme } from "@prisma/client";
import { brand } from "@nova/config";
import { recordAudit } from "../audit/auditService.js";
import { ValidationError } from "../records/recordsService.js";
import { InvalidScheduleError } from "../blog/blogService.js";
import { CONDITION_OPERATORS, matchesCondition, type FilterCondition } from "../../lib/conditionMatching.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { THEME_VARS } from "./pageRenderer.js";
import { getStarterBlocksForGoal, PAGE_GOALS, type PageGoal } from "./pageGoals.js";

export class PageSlugConflictError extends Error {}

/** Attaches the full public URL (e.g. "https://nova.app/public/pages/acme/pricing")
 * so callers - the REST API, the AI assistant - never have to reconstruct
 * it themselves. Looks up the tenant's slug fresh rather than threading it
 * through every call site. */
async function withPublicUrl<T extends { slug: string }>(db: TenantDb, tenantId: string, page: T): Promise<T & { publicUrl: string }> {
  const tenant = await db.tenant.findUniqueOrThrow({ where: { id: tenantId } });
  return { ...page, publicUrl: `${brand.url}/public/pages/${tenant.slug}/${page.slug}` };
}

// "columns" added 2026-12-02 alongside the real drag-drop canvas
// (apps/web/src/BlockList.tsx) - the one true "layout" block, everything
// else is still a single flat flow. "html"/"spacer"/"form"/"video" added
// the same day - see docs/ARCHITECTURE.md -> "CMS page builder depth".
// "dynamic" added 2026-12-02 - swaps its content by visitor condition
// (see pageRenderer.ts's renderBlock "dynamic" case and
// publicPagesRoutes.ts's dynamic-content endpoint for the client-side swap).
const BLOCK_TYPES = ["heading", "paragraph", "image", "button", "divider", "spacer", "html", "columns", "form", "video", "dynamic"] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];

export interface PageBlock {
  type: BlockType;
  // Loosely typed on purpose - validated per-type at render time
  // (unrecognized fields are simply ignored), same tradeoff the generic
  // CrmRecord.properties JSONB makes elsewhere in this codebase.
  [key: string]: unknown;
}

const MAX_SPACER_HEIGHT = 400;

/** Exported so BlogPost (same PageBlock shape) reuses this validation
 * instead of a second copy - see blogService.ts. `depth` guards against
 * a "columns" block nesting another "columns" block inside itself -
 * unbounded nesting buys nothing a flat columns-of-simple-blocks shape
 * doesn't already cover, and makes both the editor and the renderer
 * meaningfully more complex for no real benefit, so it's rejected
 * outright rather than silently allowed. */
export function validateBlocks(blocks: unknown, depth = 0): PageBlock[] {
  if (!Array.isArray(blocks)) {
    throw new ValidationError("blocks must be an array");
  }
  for (const block of blocks) {
    if (typeof block !== "object" || block === null || !("type" in block)) {
      throw new ValidationError("each block must be an object with a \"type\"");
    }
    const type = (block as { type: unknown }).type;
    if (typeof type !== "string" || !BLOCK_TYPES.includes(type as BlockType)) {
      throw new ValidationError(`unknown block type "${String(type)}" - valid types: ${BLOCK_TYPES.join(", ")}`);
    }
    if (type === "columns") {
      if (depth > 0) {
        throw new ValidationError("a columns block cannot contain another columns block");
      }
      const columns = (block as { columns: unknown }).columns;
      if (!Array.isArray(columns) || columns.length < 2 || columns.length > 3) {
        throw new ValidationError("a columns block must have 2 or 3 columns");
      }
      for (const column of columns) {
        validateBlocks(column, depth + 1);
      }
    }
    if (type === "spacer") {
      const height = (block as { height?: unknown }).height;
      if (height !== undefined && (typeof height !== "number" || height < 0 || height > MAX_SPACER_HEIGHT)) {
        throw new ValidationError(`spacer height must be between 0 and ${MAX_SPACER_HEIGHT}`);
      }
    }
    if (type === "dynamic") {
      // Same one-level-deep rule "columns" uses, and for the same reason -
      // a dynamic block nested inside columns (or another dynamic block)
      // buys nothing over a flat page and meaningfully complicates both the
      // editor and the client-side swap script below.
      if (depth > 0) {
        throw new ValidationError("a dynamic block cannot be nested inside columns or another dynamic block");
      }
      const condition = (block as { condition?: unknown }).condition;
      if (typeof condition !== "object" || condition === null) {
        throw new ValidationError("a dynamic block requires a condition");
      }
      const { property, operator } = condition as { property?: unknown; operator?: unknown };
      if (typeof property !== "string" || !property.trim()) {
        throw new ValidationError("a dynamic block's condition requires a non-empty property");
      }
      if (typeof operator !== "string" || !CONDITION_OPERATORS.includes(operator as (typeof CONDITION_OPERATORS)[number])) {
        throw new ValidationError(`a dynamic block's condition operator must be one of: ${CONDITION_OPERATORS.join(", ")}`);
      }
      validateBlocks((block as { matchBlocks?: unknown }).matchBlocks, depth + 1);
      validateBlocks((block as { fallbackBlocks?: unknown }).fallbackBlocks, depth + 1);
    }
  }
  return blocks as PageBlock[];
}

export async function createPage(
  db: TenantDb,
  params: { tenantId: string; slug: string; title: string; goal?: PageGoal; actorType: ActorType; actorId: string },
) {
  const existing = await db.landingPage.findUnique({
    where: { tenantId_slug: { tenantId: params.tenantId, slug: params.slug } },
  });
  if (existing) {
    throw new PageSlugConflictError(`A page with slug "${params.slug}" already exists`);
  }
  if (params.goal !== undefined && !PAGE_GOALS.includes(params.goal)) {
    throw new ValidationError(`goal must be one of: ${PAGE_GOALS.join(", ")}`);
  }

  const page = await db.landingPage.create({
    data: {
      tenantId: params.tenantId,
      slug: params.slug,
      title: params.title,
      goal: params.goal ?? null,
      blocks: (params.goal ? getStarterBlocksForGoal(params.goal) : []) as object,
    },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "page.create",
    recordId: page.id,
    after: { slug: params.slug, title: params.title, goal: params.goal },
  });

  return withPublicUrl(db, params.tenantId, page);
}

export async function updatePageBlocks(
  db: TenantDb,
  params: { tenantId: string; pageId: string; blocks: unknown; actorType: ActorType; actorId: string },
) {
  const blocks = validateBlocks(params.blocks);
  const existing = await db.landingPage.findFirstOrThrow({ where: { id: params.pageId, tenantId: params.tenantId } });

  const updated = await db.landingPage.update({
    where: { id: params.pageId },
    data: { blocks: blocks as object },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "page.update_blocks",
    recordId: existing.id,
    before: existing.blocks as object,
    after: blocks as object,
  });

  return withPublicUrl(db, params.tenantId, updated);
}

export async function updatePageMeta(
  db: TenantDb,
  params: { tenantId: string; pageId: string; metaDescription: string | null },
) {
  await db.landingPage.findFirstOrThrow({ where: { id: params.pageId, tenantId: params.tenantId } });
  const updated = await db.landingPage.update({
    where: { id: params.pageId },
    data: { metaDescription: params.metaDescription },
  });
  return withPublicUrl(db, params.tenantId, updated);
}

export async function updatePageTheme(
  db: TenantDb,
  params: { tenantId: string; pageId: string; theme: PageTheme },
) {
  await db.landingPage.findFirstOrThrow({ where: { id: params.pageId, tenantId: params.tenantId } });
  const updated = await db.landingPage.update({
    where: { id: params.pageId },
    data: { theme: params.theme },
  });
  return withPublicUrl(db, params.tenantId, updated);
}

/**
 * Assigns (or clears) a tenant-defined custom theme - the authenticated
 * builder path, so unlike resolveThemeVars below this fails loudly on a
 * bad id (a tenant picking a theme that doesn't exist is a mistake worth
 * surfacing immediately, not silently swallowing).
 */
export async function setPageCustomTheme(
  db: TenantDb,
  params: { tenantId: string; pageId: string; customThemeId: string | null },
) {
  await db.landingPage.findFirstOrThrow({ where: { id: params.pageId, tenantId: params.tenantId } });

  if (params.customThemeId !== null) {
    const themeType = await getObjectTypeByName(db, params.tenantId, "page_theme");
    const theme = await db.crmRecord.findFirst({
      where: { id: params.customThemeId, tenantId: params.tenantId, objectTypeId: themeType.id },
    });
    if (!theme) {
      throw new ValidationError("That custom theme does not exist.");
    }
  }

  const updated = await db.landingPage.update({
    where: { id: params.pageId },
    data: { customThemeId: params.customThemeId },
  });
  return withPublicUrl(db, params.tenantId, updated);
}

const SAFE_HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const SAFE_FONT_FAMILIES = ["system-ui, sans-serif", "Georgia, serif", "Helvetica, Arial, sans-serif", "'Courier New', monospace"];

/**
 * Builds the CSS custom-properties string renderPageHtml inlines into a
 * public page's <style> block. THEME_VARS's enum-keyed entries are
 * hardcoded strings a developer wrote, so they're safe by construction;
 * a tenant-defined "page_theme" CrmRecord is NOT - its fields are stored
 * as free TEXT and can be edited directly via the generic
 * PATCH /records/page_theme/:id route at any time, bypassing whatever the
 * builder UI enforces. That makes THIS function, run fresh on every
 * render, the actual trust boundary - not the object type, not the
 * assignment-time check in setPageCustomTheme above. Every field is
 * validated independently and falls back to that one field's DEFAULT
 * value rather than rejecting the whole theme, so one bad/edited field
 * doesn't take down an otherwise-fine theme. Never throws - a page must
 * never 500 because its theme reference went stale or was deleted.
 */
export async function resolveThemeVars(
  db: TenantDb,
  tenantId: string,
  page: { theme: PageTheme; customThemeId: string | null },
): Promise<string> {
  const fallback = THEME_VARS[page.theme ?? "DEFAULT"];
  if (!page.customThemeId) return fallback;

  try {
    const themeType = await getObjectTypeByName(db, tenantId, "page_theme");
    const record = await db.crmRecord.findFirst({
      where: { id: page.customThemeId, tenantId, objectTypeId: themeType.id },
    });
    if (!record) return fallback;

    const props = (record.properties ?? {}) as Record<string, unknown>;
    const defaults = THEME_VARS.DEFAULT;
    const defaultParts = Object.fromEntries(
      defaults
        .split(";")
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
          const [key, ...rest] = part.split(":");
          return [key.trim(), rest.join(":").trim()];
        }),
    );

    const safeColor = (value: unknown, fallbackVar: string): string =>
      typeof value === "string" && SAFE_HEX_COLOR.test(value) ? value : defaultParts[fallbackVar];
    const safeFont = (value: unknown): string =>
      typeof value === "string" && SAFE_FONT_FAMILIES.includes(value) ? value : "system-ui, sans-serif";

    const bg = safeColor(props.bg_color, "--nova-bg");
    const fg = safeColor(props.fg_color, "--nova-fg");
    const accent = safeColor(props.accent_color, "--nova-accent");
    const accentFg = safeColor(props.accent_fg_color, "--nova-accent-fg");
    const font = safeFont(props.font_family);

    return `--nova-bg:${bg}; --nova-fg:${fg}; --nova-accent:${accent}; --nova-accent-fg:${accentFg}; --nova-font:${font};`;
  } catch {
    return fallback;
  }
}

/**
 * The public dynamic-content endpoint's one job: given a visitor token and a
 * batch of {id, condition} pairs lifted straight off the page (see
 * pageRenderer.ts's renderBlocksToHtmlWithDynamic), return which ones match
 * this visitor - NEVER the visitor's actual property values, only booleans,
 * so a public caller can swap DOM content but can't use this endpoint to
 * exfiltrate CRM data. An unknown/not-yet-identified visitor (no
 * TrackingVisitor row, or one with no linked record yet) simply matches
 * nothing - the page's fallback content already covers that case.
 */
export async function evaluateDynamicContentConditions(
  db: TenantDb,
  params: { tenantId: string; visitorToken: string; blocks: Array<{ id: string; condition: FilterCondition }> },
): Promise<Record<string, boolean>> {
  const visitor = await db.trackingVisitor.findUnique({ where: { token: params.visitorToken } });
  const properties: Record<string, unknown> =
    visitor && visitor.tenantId === params.tenantId && visitor.recordId
      ? ((await db.crmRecord.findUnique({ where: { id: visitor.recordId } }))?.properties as Record<string, unknown> | undefined) ?? {}
      : {};

  const results: Record<string, boolean> = {};
  for (const block of params.blocks) {
    results[block.id] = matchesCondition(properties, block.condition);
  }
  return results;
}

/** Every published page's URL, for the per-tenant sitemap. */
export async function listPublishedPageSlugs(db: TenantDb, tenantId: string) {
  return db.landingPage.findMany({
    where: { tenantId, status: "PUBLISHED" },
    select: { slug: true, updatedAt: true },
  });
}

/** A manual publish/unpublish always clears any pending schedule - same
 * "manual override wins" reasoning as blogService.ts's setBlogPostStatus. */
export async function setPageStatus(
  db: TenantDb,
  params: { tenantId: string; pageId: string; status: "DRAFT" | "PUBLISHED"; actorType: ActorType; actorId: string },
) {
  const page = await db.landingPage.update({
    where: { id: params.pageId },
    data: { status: params.status, scheduledAt: null },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: params.status === "PUBLISHED" ? "page.publish" : "page.unpublish",
    recordId: page.id,
  });

  return withPublicUrl(db, params.tenantId, page);
}

/**
 * Scheduled future-dated publishing (added 2026-12-15, see
 * docs/ARCHITECTURE.md -> "Scheduled page publishing"). Pass a future Date
 * to schedule (forces the page to DRAFT if it wasn't already - a schedule
 * only makes sense for a not-yet-published page), or `null` to cancel a
 * pending schedule without otherwise touching the page.
 * pageScheduleProcessor.ts's poller is what actually flips the page to
 * PUBLISHED once `scheduledAt` is due. Reuses blogService.ts's
 * InvalidScheduleError - same validation shape, no need for a second class.
 */
export async function schedulePage(
  db: TenantDb,
  params: { tenantId: string; pageId: string; scheduledAt: Date | null; actorType: ActorType; actorId: string },
) {
  const existing = await db.landingPage.findFirstOrThrow({ where: { id: params.pageId, tenantId: params.tenantId } });

  if (params.scheduledAt) {
    if (params.scheduledAt.getTime() <= Date.now()) {
      throw new InvalidScheduleError("Scheduled time must be in the future");
    }
    if (existing.status === "PUBLISHED") {
      throw new InvalidScheduleError("This page is already published - unpublish it first to reschedule");
    }
  }

  const page = await db.landingPage.update({
    where: { id: params.pageId },
    data: { scheduledAt: params.scheduledAt, status: params.scheduledAt ? "DRAFT" : existing.status },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: params.scheduledAt ? "page.schedule" : "page.unschedule",
    recordId: page.id,
    after: params.scheduledAt ? { scheduledAt: params.scheduledAt.toISOString() } : undefined,
  });

  return withPublicUrl(db, params.tenantId, page);
}

export async function listPages(db: TenantDb, tenantId: string) {
  const pages = await db.landingPage.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" } });
  return Promise.all(pages.map((page) => withPublicUrl(db, tenantId, page)));
}

export async function getPage(db: TenantDb, tenantId: string, pageId: string) {
  const page = await db.landingPage.findFirstOrThrow({ where: { id: pageId, tenantId } });
  return withPublicUrl(db, tenantId, page);
}

/** For the public, unauthenticated render route only - deliberately returns
 * null instead of throwing for "not found" or "not published", so the route
 * can render a plain 404 without leaking which case it was. */
export async function getPublishedPageBySlug(db: TenantDb, tenantId: string, slug: string) {
  return db.landingPage.findFirst({ where: { tenantId, slug, status: "PUBLISHED" } });
}

/** Same "null, not throw" posture as getPublishedPageBySlug above - backs
 * the click-tracking redirect route (publicPagesRoutes.ts), which is keyed
 * by id (the id is what renderBlock bakes into each button's click URL),
 * not slug. */
export async function getPublishedPageById(db: TenantDb, tenantId: string, pageId: string) {
  return db.landingPage.findFirst({ where: { tenantId, id: pageId, status: "PUBLISHED" } });
}

/** Fire-and-forget from the public render route - never blocks or fails
 * the page render itself (analytics is best-effort, not load-bearing).
 * `referrer`/`utm*` (added 2026-11-30) are captured once at view time from
 * the request itself (Referer header, ?utm_source= etc.) - never updated
 * afterward, so a later property change can't rewrite how a view counted
 * at the time it happened. */
export async function recordPageView(
  db: TenantDb,
  params: {
    tenantId: string;
    pageId: string;
    isConversion?: boolean;
    /** Landing page click tracking (added 2026-12-19) - set when this row
     * represents a visitor clicking a button block's link rather than a
     * page view/form-conversion. See docs/ARCHITECTURE.md -> "Landing
     * page click tracking". */
    isClick?: boolean;
    clickTarget?: string | null;
    referrer?: string | null;
    utmSource?: string | null;
    utmMedium?: string | null;
    utmCampaign?: string | null;
  },
) {
  await db.pageView.create({
    data: {
      tenantId: params.tenantId,
      pageId: params.pageId,
      isConversion: params.isConversion ?? false,
      isClick: params.isClick ?? false,
      clickTarget: params.clickTarget || undefined,
      referrer: params.referrer || undefined,
      utmSource: params.utmSource || undefined,
      utmMedium: params.utmMedium || undefined,
      utmCampaign: params.utmCampaign || undefined,
    },
  });
}

/** Live-computed, never cached - same philosophy as every other report in
 * this app. Views-by-day covers the last 30 days only, enough for a
 * useful trend without an unbounded query. */
export async function getPageAnalytics(db: TenantDb, tenantId: string, pageId: string) {
  await db.landingPage.findFirstOrThrow({ where: { id: pageId, tenantId } });

  // Click rows (isClick: true - see "Landing page click tracking" below)
  // share the PageView table with views/conversions but are a distinct
  // event type, so every one of these queries excludes them explicitly
  // rather than letting them silently inflate totalViews.
  const [totalViews, totalConversions, totalClicks, byClickTargetRows, recentViews] = await Promise.all([
    db.pageView.count({ where: { tenantId, pageId, isConversion: false, isClick: false } }),
    db.pageView.count({ where: { tenantId, pageId, isConversion: true, isClick: false } }),
    db.pageView.count({ where: { tenantId, pageId, isClick: true } }),
    db.pageView.groupBy({ by: ["clickTarget"], where: { tenantId, pageId, isClick: true }, _count: { _all: true } }),
    db.pageView.findMany({
      where: { tenantId, pageId, isClick: false, createdAt: { gte: new Date(Date.now() - 30 * 24 * 3600_000) } },
      select: { createdAt: true, isConversion: true, utmSource: true, referrer: true },
    }),
  ]);

  const byDay = new Map<string, { views: number; conversions: number }>();
  const bySource = new Map<string, number>();
  for (const v of recentViews) {
    const day = v.createdAt.toISOString().slice(0, 10);
    const bucket = byDay.get(day) ?? { views: 0, conversions: 0 };
    if (v.isConversion) bucket.conversions += 1;
    else bucket.views += 1;
    byDay.set(day, bucket);

    // utm_source wins when present (explicit attribution); otherwise fall
    // back to the referrer's hostname; "direct" means neither was sent -
    // same three-tier precedence most web analytics tools use.
    let source = "direct";
    if (v.utmSource) {
      source = v.utmSource;
    } else if (v.referrer) {
      try {
        source = new URL(v.referrer).hostname;
      } catch {
        source = v.referrer;
      }
    }
    bySource.set(source, (bySource.get(source) ?? 0) + 1);
  }

  return {
    pageId,
    totalViews,
    totalConversions,
    conversionRate: totalViews > 0 ? totalConversions / totalViews : 0,
    totalClicks,
    clickThroughRate: totalViews > 0 ? totalClicks / totalViews : 0,
    byDay: Array.from(byDay.entries())
      .map(([day, counts]) => ({ day, ...counts }))
      .sort((a, b) => a.day.localeCompare(b.day)),
    bySource: Array.from(bySource.entries())
      .map(([source, count]) => ({ source, count }))
      .sort((a, b) => b.count - a.count),
    byClickTarget: byClickTargetRows
      .map((row) => ({ target: row.clickTarget ?? "unknown", count: row._count._all }))
      .sort((a, b) => b.count - a.count),
  };
}
