import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { createPage, getPageAnalytics, getPublishedPageById, recordPageView, setPageStatus } from "./pagesService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("landing page click tracking (added 2026-12-19)", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it(
    "getPublishedPageById only returns a PUBLISHED page",
    async () => {
      tenantId = await createTestTenant();
      const page = await withTenant(tenantId, (db) =>
        createPage(db, { tenantId, slug: "draft-page", title: "Draft", actorType: "USER", actorId: "test" }),
      );

      expect(await withTenant(tenantId, (db) => getPublishedPageById(db, tenantId, page.id))).toBeNull();

      await withTenant(tenantId, (db) => setPageStatus(db, { tenantId, pageId: page.id, status: "PUBLISHED", actorType: "USER", actorId: "test" }));

      const published = await withTenant(tenantId, (db) => getPublishedPageById(db, tenantId, page.id));
      expect(published?.id).toBe(page.id);
    },
    20000,
  );

  it(
    "click rows count toward totalClicks/byClickTarget but never inflate totalViews/totalConversions",
    async () => {
      tenantId = await createTestTenant();
      const page = await withTenant(tenantId, (db) =>
        createPage(db, { tenantId, slug: "pricing", title: "Pricing", actorType: "USER", actorId: "test" }),
      );

      await withTenant(tenantId, async (db) => {
        await recordPageView(db, { tenantId, pageId: page.id });
        await recordPageView(db, { tenantId, pageId: page.id, isConversion: true });
        await recordPageView(db, { tenantId, pageId: page.id, isClick: true, clickTarget: "https://example.com/signup" });
        await recordPageView(db, { tenantId, pageId: page.id, isClick: true, clickTarget: "https://example.com/signup" });
        await recordPageView(db, { tenantId, pageId: page.id, isClick: true, clickTarget: "https://example.com/pricing-pdf" });

        const analytics = await getPageAnalytics(db, tenantId, page.id);
        expect(analytics.totalViews).toBe(1);
        expect(analytics.totalConversions).toBe(1);
        expect(analytics.totalClicks).toBe(3);
        expect(analytics.clickThroughRate).toBe(3);
        expect(analytics.byClickTarget).toEqual([
          { target: "https://example.com/signup", count: 2 },
          { target: "https://example.com/pricing-pdf", count: 1 },
        ]);
      });
    },
    20000,
  );
});
