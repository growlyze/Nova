import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { createLeadForm, getFormAnalytics, honeypotFieldNameFor, recordFormView } from "./leadFormsService.js";

const dbAvailable = await isDbAvailable();

describe("honeypotFieldNameFor (added 2026-12-19)", () => {
  it("is deterministic per form id and varies across form ids", () => {
    const a = honeypotFieldNameFor("form-1");
    const b = honeypotFieldNameFor("form-1");
    const c = honeypotFieldNameFor("form-2");
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    // Starts with a fixed, non-obviously-named prefix - not something a
    // generic form-filling bot would skip just by name, but stable enough
    // for publicLeadFormRoutes.ts to recompute on every submit.
    expect(a).toMatch(/^hp_[0-9a-f]{12}$/);
  });
});

describe.skipIf(!dbAvailable)("honeypot spam protection for lead forms (added 2026-12-19)", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it(
    "a spam-flagged view counts toward spamBlockedCount but not totalViews/totalSubmissions",
    async () => {
      tenantId = await createTestTenant();
      const form = await withTenant(tenantId, (db) =>
        createLeadForm(db, { tenantId, name: "Form", objectTypeName: "contact", fieldNames: ["email"], createdBy: "tester" }),
      );

      await withTenant(tenantId, async (db) => {
        await recordFormView(db, { tenantId, formId: form.id });
        await recordFormView(db, { tenantId, formId: form.id, isConversion: true });
        await recordFormView(db, { tenantId, formId: form.id, isSpam: true });
        await recordFormView(db, { tenantId, formId: form.id, isSpam: true });

        const analytics = await getFormAnalytics(db, tenantId, form.id);
        expect(analytics.totalViews).toBe(1);
        expect(analytics.totalSubmissions).toBe(1);
        expect(analytics.spamBlockedCount).toBe(2);
      });
    },
    20000,
  );
});
