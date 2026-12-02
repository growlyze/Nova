import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "./objectTypesService.js";
import { backfillObjectTypesForTenant } from "./backfillObjectTypes.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("backfillObjectTypes - property diffing", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("adds a NEW property to an object type a tenant already has, without touching its existing properties", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      // Simulate a tenant that signed up before original_utm_source/
      // latest_utm_source existed - delete them, same shape the real
      // database looked like before this seed-list change shipped.
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      await db.propertyDefinition.deleteMany({
        where: { objectTypeId: contactType.id, name: { in: ["original_utm_source", "latest_utm_source"] } },
      });

      const before = await getObjectTypeByName(db, tenantId, "contact");
      expect(before.properties.map((p) => p.name)).not.toContain("original_utm_source");
      expect(before.properties.map((p) => p.name)).toContain("email"); // untouched

      await backfillObjectTypesForTenant(db, tenantId);

      const after = await getObjectTypeByName(db, tenantId, "contact");
      const names = after.properties.map((p) => p.name);
      expect(names).toContain("original_utm_source");
      expect(names).toContain("latest_utm_source");
      expect(names).toContain("email"); // still there, not duplicated or disturbed
      expect(names.filter((n) => n === "email")).toHaveLength(1);
    });
  });

  it("is idempotent - running it twice never creates a duplicate property", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      await backfillObjectTypesForTenant(db, tenantId);
      await backfillObjectTypesForTenant(db, tenantId);

      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const emailProps = contactType.properties.filter((p) => p.name === "email");
      expect(emailProps).toHaveLength(1);
    });
  });
});
