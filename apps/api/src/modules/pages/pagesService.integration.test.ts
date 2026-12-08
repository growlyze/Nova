import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import {
  createPage,
  evaluateDynamicContentConditions,
  getPublishedPageBySlug,
  PageSlugConflictError,
  resolveThemeVars,
  setPageCustomTheme,
  setPageStatus,
  updatePageBlocks,
} from "./pagesService.js";
import { THEME_VARS } from "./pageRenderer.js";
import { createRecord, ValidationError } from "../records/recordsService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("pages", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("creates a page in DRAFT, rejects a duplicate slug, and returns a publicUrl", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const page = await createPage(db, { tenantId, slug: "pricing", title: "Pricing", actorType: "USER", actorId: "test" });
      expect(page.status).toBe("DRAFT");
      expect(page.publicUrl).toContain("/public/pages/");
      expect(page.publicUrl).toContain("/pricing");

      await expect(
        createPage(db, { tenantId, slug: "pricing", title: "Pricing again", actorType: "USER", actorId: "test" }),
      ).rejects.toThrow(PageSlugConflictError);
    });
  });

  it("creating a page with a goal seeds its starter blocks and records the goal", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const page = await createPage(db, {
        tenantId,
        slug: "get-the-guide",
        title: "Get the guide",
        goal: "lead_generation",
        actorType: "USER",
        actorId: "test",
      });
      const blocks = page.blocks as { type: string }[];
      expect(page.goal).toBe("lead_generation");
      expect(blocks.length).toBeGreaterThan(0);
      expect(blocks.some((b) => b.type === "form")).toBe(true);
    });
  });

  it("creating a page with no goal stays blank, same as before this feature existed", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const page = await createPage(db, { tenantId, slug: "blank-page", title: "Blank", actorType: "USER", actorId: "test" });
      expect(page.goal).toBeNull();
      expect(page.blocks).toEqual([]);
    });
  });

  it("rejects an unrecognized goal", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      await expect(
        createPage(db, {
          tenantId,
          slug: "bad-goal",
          title: "Bad goal",
          // @ts-expect-error - deliberately invalid, same as a raw API caller would send
          goal: "not_a_real_goal",
          actorType: "USER",
          actorId: "test",
        }),
      ).rejects.toThrow(ValidationError);
    });
  });

  it("rejects an unknown block type", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const page = await createPage(db, { tenantId, slug: "about", title: "About", actorType: "USER", actorId: "test" });
      await expect(
        updatePageBlocks(db, {
          tenantId,
          pageId: page.id,
          blocks: [{ type: "carousel", url: "https://example.com" }],
          actorType: "USER",
          actorId: "test",
        }),
      ).rejects.toThrow(ValidationError);
    });
  });

  it("accepts a valid 2-3 column columns block, rejects a nested columns block, and rejects a wrong column count", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const page = await createPage(db, { tenantId, slug: "layout", title: "Layout", actorType: "USER", actorId: "test" });

      const valid = await updatePageBlocks(db, {
        tenantId,
        pageId: page.id,
        blocks: [{ type: "columns", columns: [[{ type: "heading", text: "Left" }], [{ type: "heading", text: "Right" }]] }],
        actorType: "USER",
        actorId: "test",
      });
      expect(valid.blocks).toHaveLength(1);

      await expect(
        updatePageBlocks(db, {
          tenantId,
          pageId: page.id,
          blocks: [{ type: "columns", columns: [[{ type: "columns", columns: [[], []] }], []] }],
          actorType: "USER",
          actorId: "test",
        }),
      ).rejects.toThrow(ValidationError);

      await expect(
        updatePageBlocks(db, {
          tenantId,
          pageId: page.id,
          blocks: [{ type: "columns", columns: [[]] }], // only 1 column
          actorType: "USER",
          actorId: "test",
        }),
      ).rejects.toThrow(ValidationError);
    });
  });

  it("rejects a spacer height outside 0-400", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const page = await createPage(db, { tenantId, slug: "spacing", title: "Spacing", actorType: "USER", actorId: "test" });
      await expect(
        updatePageBlocks(db, {
          tenantId,
          pageId: page.id,
          blocks: [{ type: "spacer", height: 9999 }],
          actorType: "USER",
          actorId: "test",
        }),
      ).rejects.toThrow(ValidationError);
    });
  });

  it("accepts a valid dynamic block, rejects nesting inside columns, rejects nesting inside another dynamic block, and rejects a bad condition", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const page = await createPage(db, { tenantId, slug: "smart", title: "Smart", actorType: "USER", actorId: "test" });

      const valid = await updatePageBlocks(db, {
        tenantId,
        pageId: page.id,
        blocks: [
          {
            type: "dynamic",
            condition: { property: "lifecycle_stage", operator: "equals", value: "customer" },
            matchBlocks: [{ type: "heading", text: "Welcome back" }],
            fallbackBlocks: [{ type: "heading", text: "Welcome" }],
          },
        ],
        actorType: "USER",
        actorId: "test",
      });
      expect(valid.blocks).toHaveLength(1);

      // dynamic nested inside columns
      await expect(
        updatePageBlocks(db, {
          tenantId,
          pageId: page.id,
          blocks: [
            {
              type: "columns",
              columns: [
                [{ type: "dynamic", condition: { property: "x", operator: "equals" }, matchBlocks: [], fallbackBlocks: [] }],
                [],
              ],
            },
          ],
          actorType: "USER",
          actorId: "test",
        }),
      ).rejects.toThrow(ValidationError);

      // dynamic nested inside another dynamic block's matchBlocks
      await expect(
        updatePageBlocks(db, {
          tenantId,
          pageId: page.id,
          blocks: [
            {
              type: "dynamic",
              condition: { property: "x", operator: "equals" },
              matchBlocks: [{ type: "dynamic", condition: { property: "y", operator: "equals" }, matchBlocks: [], fallbackBlocks: [] }],
              fallbackBlocks: [],
            },
          ],
          actorType: "USER",
          actorId: "test",
        }),
      ).rejects.toThrow(ValidationError);

      // invalid operator
      await expect(
        updatePageBlocks(db, {
          tenantId,
          pageId: page.id,
          blocks: [{ type: "dynamic", condition: { property: "x", operator: "startswith" }, matchBlocks: [], fallbackBlocks: [] }],
          actorType: "USER",
          actorId: "test",
        }),
      ).rejects.toThrow(ValidationError);
    });
  });

  it("evaluateDynamicContentConditions matches against the visitor's linked record, and matches nothing for an unknown visitor", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const contact = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { lifecycle_stage: "customer" },
        actorType: "USER",
        actorId: "test",
      });

      const visitor = await db.trackingVisitor.create({
        data: { tenantId, token: "visitor-token-1", recordId: contact.id },
      });

      const results = await evaluateDynamicContentConditions(db, {
        tenantId,
        visitorToken: visitor.token,
        blocks: [
          { id: "a", condition: { property: "lifecycle_stage", operator: "equals", value: "customer" } },
          { id: "b", condition: { property: "lifecycle_stage", operator: "equals", value: "lead" } },
        ],
      });
      expect(results).toEqual({ a: true, b: false });

      const unknownResults = await evaluateDynamicContentConditions(db, {
        tenantId,
        visitorToken: "never-seen-token",
        blocks: [{ id: "a", condition: { property: "lifecycle_stage", operator: "equals", value: "customer" } }],
      });
      expect(unknownResults).toEqual({ a: false });
    });
  });

  it("a DRAFT page is invisible to the public render lookup; a PUBLISHED one is visible", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const page = await createPage(db, { tenantId, slug: "launch", title: "Launch", actorType: "USER", actorId: "test" });
      await updatePageBlocks(db, {
        tenantId,
        pageId: page.id,
        blocks: [{ type: "heading", text: "We launched" }],
        actorType: "USER",
        actorId: "test",
      });

      expect(await getPublishedPageBySlug(db, tenantId, "launch")).toBeNull();

      await setPageStatus(db, { tenantId, pageId: page.id, status: "PUBLISHED", actorType: "USER", actorId: "test" });

      const published = await getPublishedPageBySlug(db, tenantId, "launch");
      expect(published).not.toBeNull();
      expect(published?.blocks).toEqual([{ type: "heading", text: "We launched" }]);
    });
  });

  describe("custom theme packaging", () => {
    it("resolveThemeVars falls through to the built-in enum when no custom theme is set", async () => {
      tenantId = await createTestTenant();

      await withTenant(tenantId, async (db) => {
        const vars = await resolveThemeVars(db, tenantId, { theme: "DARK", customThemeId: null });
        expect(vars).toBe(THEME_VARS.DARK);
      });
    });

    it("resolveThemeVars builds the CSS string from a fully valid custom theme", async () => {
      tenantId = await createTestTenant();

      await withTenant(tenantId, async (db) => {
        const themeType = await getObjectTypeByName(db, tenantId, "page_theme");
        const record = await createRecord(db, {
          tenantId,
          objectTypeId: themeType.id,
          properties: {
            name: "Brand",
            bg_color: "#112233",
            fg_color: "#ffffff",
            accent_color: "#ff00ff",
            accent_fg_color: "#000000",
            font_family: "Georgia, serif",
          },
          actorType: "SYSTEM",
          actorId: "test",
        });

        const vars = await resolveThemeVars(db, tenantId, { theme: "DEFAULT", customThemeId: record.id });
        expect(vars).toBe(
          "--nova-bg:#112233; --nova-fg:#ffffff; --nova-accent:#ff00ff; --nova-accent-fg:#000000; --nova-font:Georgia, serif;",
        );
      });
    });

    it("resolveThemeVars falls back to the DEFAULT value, field-by-field, for a malicious/invalid color", async () => {
      tenantId = await createTestTenant();

      await withTenant(tenantId, async (db) => {
        const themeType = await getObjectTypeByName(db, tenantId, "page_theme");
        const record = await createRecord(db, {
          tenantId,
          objectTypeId: themeType.id,
          properties: {
            name: "Evil",
            bg_color: "#112233", // valid - should be used as-is
            fg_color: "red; } body { background: url(evil) } .x {",
            accent_color: "#zzzzzz",
            accent_fg_color: "#fff", // wrong length (3 not 6) - invalid
            font_family: "system-ui, sans-serif",
          },
          actorType: "SYSTEM",
          actorId: "test",
        });

        const vars = await resolveThemeVars(db, tenantId, { theme: "DEFAULT", customThemeId: record.id });
        // Only bg_color (valid) comes from the record - every other invalid
        // field falls back to THEME_VARS.DEFAULT's own value for that field,
        // and the malicious fg_color string never reaches the output at all.
        expect(vars).not.toContain("url(evil)");
        expect(vars).not.toContain("}");
        expect(vars).toBe(THEME_VARS.DEFAULT.replace("--nova-bg:#fff;", "--nova-bg:#112233;"));
      });
    });

    it("resolveThemeVars falls back to the font safelist default for an invalid font_family", async () => {
      tenantId = await createTestTenant();

      await withTenant(tenantId, async (db) => {
        const themeType = await getObjectTypeByName(db, tenantId, "page_theme");
        const record = await createRecord(db, {
          tenantId,
          objectTypeId: themeType.id,
          properties: {
            name: "Bad font",
            bg_color: "#112233",
            fg_color: "#ffffff",
            accent_color: "#ff00ff",
            accent_fg_color: "#000000",
            font_family: "Comic Sans MS, cursive; } body { color: red } .y {",
          },
          actorType: "SYSTEM",
          actorId: "test",
        });

        const vars = await resolveThemeVars(db, tenantId, { theme: "DEFAULT", customThemeId: record.id });
        expect(vars).toContain("--nova-font:system-ui, sans-serif;");
        expect(vars).not.toContain("cursive");
      });
    });

    it("resolveThemeVars falls back to DEFAULT entirely when customThemeId points at nothing", async () => {
      tenantId = await createTestTenant();

      await withTenant(tenantId, async (db) => {
        const vars = await resolveThemeVars(db, tenantId, { theme: "DEFAULT", customThemeId: "00000000-0000-0000-0000-000000000000" });
        expect(vars).toBe(THEME_VARS.DEFAULT);
      });
    });

    it("setPageCustomTheme assigns a real theme and rejects a nonexistent one", async () => {
      tenantId = await createTestTenant();

      await withTenant(tenantId, async (db) => {
        const page = await createPage(db, { tenantId, slug: "themed", title: "Themed", actorType: "USER", actorId: "test" });
        const themeType = await getObjectTypeByName(db, tenantId, "page_theme");
        const record = await createRecord(db, {
          tenantId,
          objectTypeId: themeType.id,
          properties: { name: "Brand" },
          actorType: "SYSTEM",
          actorId: "test",
        });

        const updated = await setPageCustomTheme(db, { tenantId, pageId: page.id, customThemeId: record.id });
        expect(updated.customThemeId).toBe(record.id);

        const cleared = await setPageCustomTheme(db, { tenantId, pageId: page.id, customThemeId: null });
        expect(cleared.customThemeId).toBeNull();

        await expect(
          setPageCustomTheme(db, { tenantId, pageId: page.id, customThemeId: "00000000-0000-0000-0000-000000000000" }),
        ).rejects.toThrow(ValidationError);
      });
    });
  });
});
