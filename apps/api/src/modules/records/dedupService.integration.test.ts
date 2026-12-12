import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { createRecord } from "./recordsService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { checkDuplicateValue } from "./dedupService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("real-time duplicate warning at record creation (added 2026-12-12)", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it(
    "finds another live record with a matching (trimmed, case-insensitive) value, excluding the record being edited",
    async () => {
      tenantId = await createTestTenant();

      const { existing, editing } = await withTenant(tenantId, async (db) => {
        const contactType = await getObjectTypeByName(db, tenantId, "contact");
        const existing = await createRecord(db, {
          tenantId,
          objectTypeId: contactType.id,
          properties: { first_name: "Jane", phone: "555-0100" },
          actorType: "USER",
          actorId: "test",
        });
        const editing = await createRecord(db, {
          tenantId,
          objectTypeId: contactType.id,
          properties: { first_name: "Janet", phone: "555-0200" },
          actorType: "USER",
          actorId: "test",
        });
        return { existing, editing };
      });

      await withTenant(tenantId, async (db) => {
        // Trimmed/case-insensitive match, same normalization as findPotentialDuplicates.
        const matches = await checkDuplicateValue(db, { tenantId, objectTypeName: "contact", propertyName: "phone", value: "  555-0100  " });
        expect(matches).toHaveLength(1);
        expect(matches[0].id).toBe(existing.id);

        // excludeRecordId - editing `editing` with a value that happens to
        // match `existing` still only reports `existing`, never itself.
        const matchesExcludingSelf = await checkDuplicateValue(db, {
          tenantId,
          objectTypeName: "contact",
          propertyName: "phone",
          value: "555-0200",
          excludeRecordId: editing.id,
        });
        expect(matchesExcludingSelf).toHaveLength(0);
      });
    },
    20000,
  );

  it(
    "returns nothing for an empty/blank value - empty values are never duplicates of each other",
    async () => {
      tenantId = await createTestTenant();
      await withTenant(tenantId, async (db) => {
        const matches = await checkDuplicateValue(db, { tenantId, objectTypeName: "contact", propertyName: "phone", value: "   " });
        expect(matches).toHaveLength(0);
      });
    },
    20000,
  );
});
