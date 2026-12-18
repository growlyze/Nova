import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import {
  createPage,
  getPage,
  getPageAnalytics,
  listPages,
  resolveThemeVars,
  schedulePage,
  setPageCustomTheme,
  setPageStatus,
  updatePageBlocks,
  updatePageMeta,
  updatePageTheme,
} from "./pagesService.js";
import { renderPageHtml } from "./pageRenderer.js";
import { PAGE_GOALS } from "./pageGoals.js";

const CreatePageBody = z.object({
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "lowercase letters, numbers, and dashes only"),
  title: z.string().min(1),
  goal: z.enum(PAGE_GOALS).optional(),
});

const PAGE_THEMES = ["DEFAULT", "DARK", "BOLD", "MINIMAL"] as const;

export async function pagesRoutes(app: FastifyInstance) {
  app.get("/pages", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listPages(db, session.tenantId));
  });

  app.get("/pages/:pageId", async (req) => {
    const session = requireSession(req);
    const { pageId } = req.params as { pageId: string };
    return withTenant(session.tenantId, (db) => getPage(db, session.tenantId, pageId));
  });

  app.post("/pages", async (req, reply) => {
    const session = requireSession(req);
    const body = CreatePageBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createPage(db, { tenantId: session.tenantId, ...body, actorType: "USER", actorId: session.userId }),
    );
    return reply.code(201).send(created);
  });

  app.patch("/pages/:pageId/blocks", async (req) => {
    const session = requireSession(req);
    const { pageId } = req.params as { pageId: string };
    const { blocks } = z.object({ blocks: z.unknown() }).parse(req.body);
    return withTenant(session.tenantId, (db) =>
      updatePageBlocks(db, { tenantId: session.tenantId, pageId, blocks, actorType: "USER", actorId: session.userId }),
    );
  });

  app.patch("/pages/:pageId/status", async (req) => {
    const session = requireSession(req);
    const { pageId } = req.params as { pageId: string };
    const { status } = z.object({ status: z.enum(["DRAFT", "PUBLISHED"]) }).parse(req.body);
    return withTenant(session.tenantId, (db) =>
      setPageStatus(db, { tenantId: session.tenantId, pageId, status, actorType: "USER", actorId: session.userId }),
    );
  });

  app.patch("/pages/:pageId/schedule", async (req) => {
    const session = requireSession(req);
    const { pageId } = req.params as { pageId: string };
    const { scheduledAt } = z.object({ scheduledAt: z.string().datetime().nullable() }).parse(req.body);
    return withTenant(session.tenantId, (db) =>
      schedulePage(db, {
        tenantId: session.tenantId,
        pageId,
        scheduledAt: scheduledAt ? new Date(scheduledAt) : null,
        actorType: "USER",
        actorId: session.userId,
      }),
    );
  });

  app.patch("/pages/:pageId/meta", async (req) => {
    const session = requireSession(req);
    const { pageId } = req.params as { pageId: string };
    const { metaDescription } = z.object({ metaDescription: z.string().nullable() }).parse(req.body);
    return withTenant(session.tenantId, (db) => updatePageMeta(db, { tenantId: session.tenantId, pageId, metaDescription }));
  });

  app.patch("/pages/:pageId/theme", async (req) => {
    const session = requireSession(req);
    const { pageId } = req.params as { pageId: string };
    const { theme } = z.object({ theme: z.enum(PAGE_THEMES) }).parse(req.body);
    return withTenant(session.tenantId, (db) => updatePageTheme(db, { tenantId: session.tenantId, pageId, theme }));
  });

  app.patch("/pages/:pageId/custom-theme", async (req) => {
    const session = requireSession(req);
    const { pageId } = req.params as { pageId: string };
    const { customThemeId } = z.object({ customThemeId: z.string().nullable() }).parse(req.body);
    return withTenant(session.tenantId, (db) => setPageCustomTheme(db, { tenantId: session.tenantId, pageId, customThemeId }));
  });

  app.get("/pages/:pageId/analytics", async (req) => {
    const session = requireSession(req);
    const { pageId } = req.params as { pageId: string };
    return withTenant(session.tenantId, (db) => getPageAnalytics(db, session.tenantId, pageId));
  });

  // Renders the *current* (possibly unsaved) editor state to HTML, so the
  // admin preview pane is true WYSIWYG - no DB write, reuses the exact
  // same renderPageHtml the public route serves, so what's previewed is
  // byte-for-byte what would go live on save+publish.
  app.post("/pages/:pageId/preview", async (req) => {
    const session = requireSession(req);
    const { pageId } = req.params as { pageId: string };
    const body = z
      .object({
        blocks: z.unknown(),
        theme: z.enum(PAGE_THEMES),
        metaDescription: z.string().nullable().optional(),
        customThemeId: z.string().nullable().optional(),
      })
      .parse(req.body);
    const { page, tenantSlug, themeVars } = await withTenant(session.tenantId, async (db) => {
      const page = await getPage(db, session.tenantId, pageId);
      const tenant = await db.tenant.findUniqueOrThrow({ where: { id: session.tenantId } });
      const themeVars = await resolveThemeVars(db, session.tenantId, {
        theme: body.theme,
        customThemeId: body.customThemeId ?? null,
      });
      return { page, tenantSlug: tenant.slug, themeVars };
    });
    const html = renderPageHtml(
      {
        title: page.title,
        blocks: body.blocks,
        metaDescription: body.metaDescription ?? page.metaDescription,
        theme: body.theme,
      },
      tenantSlug,
      undefined,
      themeVars,
      pageId,
    );
    return { html };
  });
}
