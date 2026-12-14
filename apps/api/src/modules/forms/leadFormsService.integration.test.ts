import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getRecord, ValidationError } from "../records/recordsService.js";
import { createLeadForm, getFormAnalytics, recordFormView, submitLeadForm, updateLeadFormDisplay } from "./leadFormsService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("lead forms - view/conversion tracking and UTM attribution", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("tracks views and submissions separately, and computes a conversion rate", async () => {
    tenantId = await createTestTenant();

    const form = await withTenant(tenantId, (db) =>
      createLeadForm(db, {
        tenantId,
        name: "Newsletter signup",
        objectTypeName: "contact",
        fieldNames: ["email"],
        createdBy: "test",
      }),
    );

    await withTenant(tenantId, async (db) => {
      await recordFormView(db, { tenantId, formId: form.id, utmSource: "twitter" });
      await recordFormView(db, { tenantId, formId: form.id, referrer: "https://google.com/search" });
      await recordFormView(db, { tenantId, formId: form.id, isConversion: true });

      const analytics = await getFormAnalytics(db, tenantId, form.id);
      expect(analytics.totalViews).toBe(2);
      expect(analytics.totalSubmissions).toBe(1);
      expect(analytics.conversionRate).toBeCloseTo(0.5);
      expect(analytics.bySource.find((s) => s.source === "twitter")?.count).toBe(1);
      expect(analytics.bySource.find((s) => s.source === "google.com")?.count).toBe(1);
    });
  });

  it("stamps original_utm_source and latest_utm_source on a NEW contact created via form submission", async () => {
    tenantId = await createTestTenant();

    const form = await withTenant(tenantId, (db) =>
      createLeadForm(db, {
        tenantId,
        name: "Demo request",
        objectTypeName: "contact",
        fieldNames: ["email", "first_name"],
        createdBy: "test",
      }),
    );

    const record = await submitLeadForm({
      tenantId,
      formId: form.id,
      values: { email: "demo@example.com", first_name: "Demo" },
      utmSource: "linkedin",
    });

    await withTenant(tenantId, async (db) => {
      const fetched = await getRecord(db, tenantId, record.id, { isAdminOrOwner: true, teamIds: [] });
      expect(fetched.properties).toMatchObject({
        email: "demo@example.com",
        original_utm_source: "linkedin",
        latest_utm_source: "linkedin",
      });
    });
  });

  it("never overwrites an EXISTING contact's original_utm_source on a later form submission", async () => {
    tenantId = await createTestTenant();

    const form = await withTenant(tenantId, (db) =>
      createLeadForm(db, { tenantId, name: "Contact us", objectTypeName: "contact", fieldNames: ["email"], createdBy: "test" }),
    );

    const first = await submitLeadForm({ tenantId, formId: form.id, values: { email: "repeat@example.com" }, utmSource: "google" });
    const second = await submitLeadForm({ tenantId, formId: form.id, values: { email: "repeat@example.com" }, utmSource: "facebook" });
    expect(second.id).toBe(first.id); // same contact, found by email

    await withTenant(tenantId, async (db) => {
      const fetched = await getRecord(db, tenantId, first.id, { isAdminOrOwner: true, teamIds: [] });
      expect(fetched.properties).toMatchObject({
        original_utm_source: "google", // first touch, preserved
        latest_utm_source: "facebook", // most recent touch, refreshed
      });
    });
  });
});

describe.skipIf(!dbAvailable)(
  'pop-up/slide-in lead-capture forms with display rules (added 2026-12-14, see docs/ARCHITECTURE.md -> "Pop-up/slide-in lead-capture forms with display rules")',
  () => {
    let tenantId: string;

    afterEach(async () => {
      if (tenantId) await cleanupTestTenant(tenantId);
    });

    it("defaults to inline with no trigger config, unchanged prior behavior", async () => {
      tenantId = await createTestTenant();
      const form = await withTenant(tenantId, (db) =>
        createLeadForm(db, { tenantId, name: "Contact us", objectTypeName: "contact", fieldNames: ["email"], createdBy: "test" }),
      );
      expect(form.displayType).toBe("inline");
      expect(form.triggerConfig).toBeNull();
    });

    it("rejects an unknown displayType", async () => {
      tenantId = await createTestTenant();
      await withTenant(tenantId, async (db) => {
        await expect(
          createLeadForm(db, {
            tenantId,
            name: "Bad form",
            objectTypeName: "contact",
            fieldNames: ["email"],
            displayType: "carousel",
            createdBy: "test",
          }),
        ).rejects.toThrow(ValidationError);
      });
    });

    it("rejects a scroll_percent trigger outside 1-100", async () => {
      tenantId = await createTestTenant();
      await withTenant(tenantId, async (db) => {
        await expect(
          createLeadForm(db, {
            tenantId,
            name: "Bad trigger",
            objectTypeName: "contact",
            fieldNames: ["email"],
            displayType: "popup",
            triggerConfig: { trigger: "scroll_percent", percent: 150 },
            createdBy: "test",
          }),
        ).rejects.toThrow(ValidationError);
      });
    });

    it("creates a popup form with a time_delay trigger and reads it back", async () => {
      tenantId = await createTestTenant();
      const form = await withTenant(tenantId, (db) =>
        createLeadForm(db, {
          tenantId,
          name: "Exit offer",
          objectTypeName: "contact",
          fieldNames: ["email"],
          displayType: "popup",
          triggerConfig: { trigger: "time_delay", delaySeconds: 10 },
          createdBy: "test",
        }),
      );
      expect(form.displayType).toBe("popup");
      expect(form.triggerConfig).toMatchObject({ trigger: "time_delay", delaySeconds: 10 });
    });

    it("updateLeadFormDisplay can switch an existing form's display rules, then clear them back to inline", async () => {
      tenantId = await createTestTenant();
      const form = await withTenant(tenantId, (db) =>
        createLeadForm(db, { tenantId, name: "Newsletter", objectTypeName: "contact", fieldNames: ["email"], createdBy: "test" }),
      );

      const updated = await withTenant(tenantId, (db) =>
        updateLeadFormDisplay(db, {
          tenantId,
          formId: form.id,
          displayType: "slide_in",
          triggerConfig: { trigger: "scroll_percent", percent: 40 },
        }),
      );
      expect(updated.displayType).toBe("slide_in");
      expect(updated.triggerConfig).toMatchObject({ trigger: "scroll_percent", percent: 40 });

      const cleared = await withTenant(tenantId, (db) =>
        updateLeadFormDisplay(db, { tenantId, formId: form.id, displayType: "inline", triggerConfig: null }),
      );
      expect(cleared.displayType).toBe("inline");
      expect(cleared.triggerConfig).toBeNull();
    });
  },
);
