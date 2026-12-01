import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getOverview, getPropertyBreakdown } from "./reportsService.js";
import { createRecord } from "../records/recordsService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("reports", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("getOverview counts records per object type, including recency buckets", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      await createRecord(db, { tenantId, objectTypeId: contactType.id, properties: { first_name: "A" }, actorType: "USER", actorId: "test" });
      await createRecord(db, { tenantId, objectTypeId: contactType.id, properties: { first_name: "B" }, actorType: "USER", actorId: "test" });

      const overview = await getOverview(db, tenantId, { isAdminOrOwner: true, teamIds: [] });
      const contactRow = overview.find((r) => r.objectTypeName === "contact");
      expect(contactRow?.total).toBe(2);
      expect(contactRow?.createdLast7Days).toBe(2);
      expect(contactRow?.createdLast30Days).toBe(2);

      const dealRow = overview.find((r) => r.objectTypeName === "deal");
      expect(dealRow?.total).toBe(0);
    });
  });

  it("getPropertyBreakdown groups records by a property's value", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const dealType = await getObjectTypeByName(db, tenantId, "deal");
      await createRecord(db, { tenantId, objectTypeId: dealType.id, properties: { name: "A", amount: 10 }, actorType: "USER", actorId: "test" });
      await createRecord(db, { tenantId, objectTypeId: dealType.id, properties: { name: "B", amount: 20 }, actorType: "USER", actorId: "test" });
      await createRecord(db, { tenantId, objectTypeId: dealType.id, properties: { name: "C" }, actorType: "USER", actorId: "test" });

      const breakdown = await getPropertyBreakdown(db, {
        tenantId,
        objectTypeName: "deal",
        propertyName: "amount",
        viewer: { isAdminOrOwner: true, teamIds: [] },
      });
      expect(breakdown.total).toBe(3);
      const values = breakdown.breakdown.map((b) => b.value).sort();
      expect(values).toEqual(["(empty)", "10", "20"]);
    });
  });
});
