import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { getHomeSummary } from "./homeService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("home dashboard summary", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("counts records per object type and sums deal amounts", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const dealType = await getObjectTypeByName(db, tenantId, "deal");

      await createRecord(db, { tenantId, objectTypeId: contactType.id, properties: { email: "a@example.com" }, actorType: "SYSTEM", actorId: "test" });
      await createRecord(db, { tenantId, objectTypeId: contactType.id, properties: { email: "b@example.com" }, actorType: "SYSTEM", actorId: "test" });
      await createRecord(db, { tenantId, objectTypeId: dealType.id, properties: { name: "Deal A", amount: 1000 }, actorType: "SYSTEM", actorId: "test" });
      await createRecord(db, { tenantId, objectTypeId: dealType.id, properties: { name: "Deal B", amount: 2500 }, actorType: "SYSTEM", actorId: "test" });

      const summary = await getHomeSummary(db, tenantId);
      expect(summary.counts.contact).toBe(2);
      expect(summary.counts.deal).toBe(2);
      expect(summary.counts.company).toBe(0);
      expect(summary.openDealValue).toBe(3500);
    });
  });

  it("includes recent activity with a resolved actor name, newest first", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      // actorType USER with an actorId that isn't a real User row - exercises
      // the "couldn't resolve a name, fall back to the raw id" branch.
      await createRecord(db, { tenantId, objectTypeId: contactType.id, properties: { email: "first@example.com" }, actorType: "USER", actorId: "nonexistent-user-id" });
      await createRecord(db, { tenantId, objectTypeId: contactType.id, properties: { email: "second@example.com" }, actorType: "USER", actorId: "nonexistent-user-id" });

      const summary = await getHomeSummary(db, tenantId);
      expect(summary.recentActivity.length).toBeGreaterThanOrEqual(2);
      expect(summary.recentActivity[0].actorName).toBe("nonexistent-user-id");
      expect(new Date(summary.recentActivity[0].createdAt).getTime()).toBeGreaterThanOrEqual(
        new Date(summary.recentActivity[1].createdAt).getTime(),
      );
    });
  });
});
