import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { ValidationError } from "../records/recordsService.js";
import { createCta, deleteCta, getCtaAnalytics, getPublicCta, listCtas, recordCtaEvent } from "./ctaService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("calls-to-action (CTA) tool (added 2026-12-14, see docs/ARCHITECTURE.md -> \"Calls-to-action (CTA) tool\")", () => {
  let tenantId: string;
  let tenantSlug: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  async function setup() {
    tenantId = await createTestTenant();
    return withTenant(tenantId, (db) => db.tenant.findUniqueOrThrow({ where: { id: tenantId } }));
  }

  it("rejects a CTA whose destination isn't a real http(s) URL", async () => {
    await setup();
    await withTenant(tenantId, async (db) => {
      await expect(
        createCta(db, { tenantId, name: "Bad CTA", buttonText: "Click me", targetUrl: "javascript:alert(1)", createdBy: "test" }),
      ).rejects.toThrow(ValidationError);
    });
  });

  it("creates a CTA and lists it back for the tenant", async () => {
    await setup();
    const cta = await withTenant(tenantId, (db) =>
      createCta(db, { tenantId, name: "Download the ebook", buttonText: "Get it now", targetUrl: "https://example.com/ebook", createdBy: "test" }),
    );
    const listed = await withTenant(tenantId, (db) => listCtas(db, tenantId));
    expect(listed.map((c) => c.id)).toContain(cta.id);
  });

  it("is reachable through the public, unauthenticated tenant-slug lookup", async () => {
    const tenant = await setup();
    tenantSlug = tenant.slug;
    const cta = await withTenant(tenantId, (db) =>
      createCta(db, { tenantId, name: "Book a demo", buttonText: "Book now", targetUrl: "https://example.com/book", createdBy: "test" }),
    );

    const result = await getPublicCta(tenantSlug, cta.id);
    expect(result?.cta.id).toBe(cta.id);
    expect(await getPublicCta(tenantSlug, "00000000-0000-0000-0000-000000000000")).toBeNull();
    expect(await getPublicCta("no-such-tenant-slug", cta.id)).toBeNull();
  });

  it("tracks views and clicks separately, and computes a click-through rate", async () => {
    await setup();
    const cta = await withTenant(tenantId, (db) =>
      createCta(db, { tenantId, name: "Free trial", buttonText: "Start trial", targetUrl: "https://example.com/trial", createdBy: "test" }),
    );

    await withTenant(tenantId, async (db) => {
      await recordCtaEvent(db, { tenantId, ctaId: cta.id });
      await recordCtaEvent(db, { tenantId, ctaId: cta.id });
      await recordCtaEvent(db, { tenantId, ctaId: cta.id, isClick: true });

      const analytics = await getCtaAnalytics(db, tenantId, cta.id);
      expect(analytics.totalViews).toBe(2);
      expect(analytics.totalClicks).toBe(1);
      expect(analytics.clickThroughRate).toBeCloseTo(0.5);
    });
  });

  it("deleting a CTA removes it from the tenant's list", async () => {
    await setup();
    const cta = await withTenant(tenantId, (db) =>
      createCta(db, { tenantId, name: "Temp CTA", buttonText: "Click", targetUrl: "https://example.com", createdBy: "test" }),
    );
    await withTenant(tenantId, (db) => deleteCta(db, tenantId, cta.id));
    const listed = await withTenant(tenantId, (db) => listCtas(db, tenantId));
    expect(listed.map((c) => c.id)).not.toContain(cta.id);
  });
});
