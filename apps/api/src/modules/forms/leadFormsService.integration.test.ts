import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getRecord } from "../records/recordsService.js";
import { createLeadForm, getFormAnalytics, recordFormView, submitLeadForm } from "./leadFormsService.js";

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
