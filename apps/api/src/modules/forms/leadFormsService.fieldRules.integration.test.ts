import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { ValidationError } from "../records/recordsService.js";
import { createLeadForm, submitLeadForm, updateLeadFormFieldRules } from "./leadFormsService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("conditional/dependent form fields (added 2026-12-19)", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it(
    "rejects a rule referencing an unknown field",
    async () => {
      tenantId = await createTestTenant();
      await withTenant(tenantId, async (db) => {
        await expect(
          createLeadForm(db, {
            tenantId,
            name: "Form",
            objectTypeName: "contact",
            fieldNames: ["email", "first_name"],
            fieldRules: [{ fieldName: "not_a_real_field", showWhen: { property: "email", operator: "is_not_empty" } }],
            createdBy: "tester",
          }),
        ).rejects.toThrow(ValidationError);
      });
    },
    20000,
  );

  it(
    "rejects a field gating its own visibility",
    async () => {
      tenantId = await createTestTenant();
      await withTenant(tenantId, async (db) => {
        await expect(
          createLeadForm(db, {
            tenantId,
            name: "Form",
            objectTypeName: "contact",
            fieldNames: ["email", "first_name"],
            fieldRules: [{ fieldName: "email", showWhen: { property: "email", operator: "is_not_empty" } }],
            createdBy: "tester",
          }),
        ).rejects.toThrow(ValidationError);
      });
    },
    20000,
  );

  it(
    "rejects a cycle across multiple rules",
    async () => {
      tenantId = await createTestTenant();
      await withTenant(tenantId, async (db) => {
        await expect(
          createLeadForm(db, {
            tenantId,
            name: "Form",
            objectTypeName: "contact",
            fieldNames: ["email", "first_name", "last_name"],
            fieldRules: [
              { fieldName: "first_name", showWhen: { property: "last_name", operator: "is_not_empty" } },
              { fieldName: "last_name", showWhen: { property: "first_name", operator: "is_not_empty" } },
            ],
            createdBy: "tester",
          }),
        ).rejects.toThrow(ValidationError);
      });
    },
    20000,
  );

  it(
    "rejects more than one rule for the same field",
    async () => {
      tenantId = await createTestTenant();
      await withTenant(tenantId, async (db) => {
        await expect(
          createLeadForm(db, {
            tenantId,
            name: "Form",
            objectTypeName: "contact",
            fieldNames: ["email", "first_name", "last_name"],
            fieldRules: [
              { fieldName: "first_name", showWhen: { property: "email", operator: "is_not_empty" } },
              { fieldName: "first_name", showWhen: { property: "last_name", operator: "is_not_empty" } },
            ],
            createdBy: "tester",
          }),
        ).rejects.toThrow(ValidationError);
      });
    },
    20000,
  );

  it(
    '"equals"/"not_equals" require a value to compare against',
    async () => {
      tenantId = await createTestTenant();
      await withTenant(tenantId, async (db) => {
        await expect(
          createLeadForm(db, {
            tenantId,
            name: "Form",
            objectTypeName: "contact",
            fieldNames: ["email", "first_name"],
            fieldRules: [{ fieldName: "first_name", showWhen: { property: "email", operator: "equals" } }],
            createdBy: "tester",
          }),
        ).rejects.toThrow(ValidationError);
      });
    },
    20000,
  );

  it(
    "submitLeadForm drops the value of a field hidden by its rule, even in a multi-layer chain",
    async () => {
      tenantId = await createTestTenant();
      const form = await withTenant(tenantId, (db) =>
        createLeadForm(db, {
          tenantId,
          name: "Form",
          objectTypeName: "contact",
          fieldNames: ["email", "lead_status", "first_name", "last_name"],
          fieldRules: [
            // first_name only shows once lead_status is "open"...
            { fieldName: "first_name", showWhen: { property: "lead_status", operator: "equals", value: "open" } },
            // ...and last_name only shows once first_name is itself visible AND filled in -
            // a genuinely multi-layer chain, the exact shape HubSpot's own
            // community forum says it can't do (capped at one rule per property).
            { fieldName: "last_name", showWhen: { property: "first_name", operator: "is_not_empty" } },
          ],
          createdBy: "tester",
        }),
      );

      // lead_status never set to "open" - first_name (and therefore last_name,
      // whose trigger is itself hidden) should both be dropped even though
      // values were submitted for them.
      const hiddenRecord = await submitLeadForm({
        tenantId,
        formId: form.id,
        values: { email: "chain1@example.com", lead_status: "new", first_name: "Shouldn't", last_name: "Persist" },
      });
      expect((hiddenRecord.properties as Record<string, unknown>).first_name).toBeUndefined();
      expect((hiddenRecord.properties as Record<string, unknown>).last_name).toBeUndefined();
      expect((hiddenRecord.properties as Record<string, unknown>).lead_status).toBe("new");

      // lead_status "open" reveals first_name, which in turn reveals last_name -
      // both should now persist.
      const visibleRecord = await submitLeadForm({
        tenantId,
        formId: form.id,
        values: { email: "chain2@example.com", lead_status: "open", first_name: "Ada", last_name: "Lovelace" },
      });
      expect((visibleRecord.properties as Record<string, unknown>).first_name).toBe("Ada");
      expect((visibleRecord.properties as Record<string, unknown>).last_name).toBe("Lovelace");
    },
    20000,
  );

  it(
    "updateLeadFormFieldRules replaces rules, and null/[] clears them back to always-visible",
    async () => {
      tenantId = await createTestTenant();
      const form = await withTenant(tenantId, (db) =>
        createLeadForm(db, {
          tenantId,
          name: "Form",
          objectTypeName: "contact",
          fieldNames: ["email", "lead_status", "first_name"],
          createdBy: "tester",
        }),
      );
      expect(form.fieldRules).toBeNull();

      const updated = await withTenant(tenantId, (db) =>
        updateLeadFormFieldRules(db, {
          tenantId,
          formId: form.id,
          fieldRules: [{ fieldName: "first_name", showWhen: { property: "lead_status", operator: "equals", value: "open" } }],
        }),
      );
      expect((updated.fieldRules as unknown[]).length).toBe(1);

      const cleared = await withTenant(tenantId, (db) => updateLeadFormFieldRules(db, { tenantId, formId: form.id, fieldRules: null }));
      expect(cleared.fieldRules).toBeNull();
    },
    20000,
  );
});
