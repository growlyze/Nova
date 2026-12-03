import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import {
  createPage,
  evaluateDynamicContentConditions,
  getPublishedPageBySlug,
  PageSlugConflictError,
  setPageStatus,
  updatePageBlocks,
} from "./pagesService.js";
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
});
