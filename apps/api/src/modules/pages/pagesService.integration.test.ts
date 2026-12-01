import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { createPage, getPublishedPageBySlug, PageSlugConflictError, setPageStatus, updatePageBlocks } from "./pagesService.js";
import { ValidationError } from "../records/recordsService.js";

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
          blocks: [{ type: "video", url: "https://example.com" }],
          actorType: "USER",
          actorId: "test",
        }),
      ).rejects.toThrow(ValidationError);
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
