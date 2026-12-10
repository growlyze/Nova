import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord, ValidationError } from "../records/recordsService.js";
import { addSplit, listSplits, recalculateSplitAmounts, removeSplit, updateSplitPercent } from "./dealSplitsService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("deal splits (added 2026-12-10)", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  async function makeDealAndReps(amount: number) {
    return withTenant(tenantId, async (db) => {
      const dealType = await getObjectTypeByName(db, tenantId, "deal");
      const deal = await createRecord(db, {
        tenantId,
        objectTypeId: dealType.id,
        properties: { name: "Test deal", amount, currency: "USD" },
        actorType: "USER",
        actorId: "test",
      });
      const repA = await db.user.create({ data: { tenantId, email: "a@example.com", name: "Rep A", role: "member", passwordHash: "x" } });
      const repB = await db.user.create({ data: { tenantId, email: "b@example.com", name: "Rep B", role: "member", passwordHash: "x" } });
      return { deal, repA, repB };
    });
  }

  it("creates a split and computes its amount from the deal's amount", async () => {
    tenantId = await createTestTenant();
    const { deal, repA } = await makeDealAndReps(10000);

    await withTenant(tenantId, async (db) => {
      const split = await addSplit(db, { tenantId, dealId: deal.id, repUserId: repA.id, percent: 60, actorId: "test" });
      expect((split.properties as Record<string, unknown>).amount).toBe(6000);

      const splits = await listSplits(db, tenantId, deal.id);
      expect(splits).toHaveLength(1);
    });
  });

  it("rejects a split that would push total allocation over 100%", async () => {
    tenantId = await createTestTenant();
    const { deal, repA, repB } = await makeDealAndReps(10000);

    await withTenant(tenantId, async (db) => {
      await addSplit(db, { tenantId, dealId: deal.id, repUserId: repA.id, percent: 70, actorId: "test" });
      await expect(
        addSplit(db, { tenantId, dealId: deal.id, repUserId: repB.id, percent: 40, actorId: "test" }),
      ).rejects.toThrow(ValidationError);
    });
  });

  it("allows updating a split's own percent up to the remaining budget", async () => {
    tenantId = await createTestTenant();
    const { deal, repA, repB } = await makeDealAndReps(10000);

    await withTenant(tenantId, async (db) => {
      const splitA = await addSplit(db, { tenantId, dealId: deal.id, repUserId: repA.id, percent: 50, actorId: "test" });
      await addSplit(db, { tenantId, dealId: deal.id, repUserId: repB.id, percent: 30, actorId: "test" });

      // 50 -> 70 is fine (70 + 30 = 100), since the budget check excludes
      // this split's own existing percent before re-checking the total.
      const updated = await updateSplitPercent(db, { tenantId, dealId: deal.id, splitId: splitA.id, percent: 70, actorId: "test" });
      expect((updated.properties as Record<string, unknown>).amount).toBe(7000);

      // 70 -> 80 would make 80 + 30 = 110, over budget.
      await expect(
        updateSplitPercent(db, { tenantId, dealId: deal.id, splitId: splitA.id, percent: 80, actorId: "test" }),
      ).rejects.toThrow(ValidationError);
    });
  });

  it("removing a split frees up its percent for another rep", async () => {
    tenantId = await createTestTenant();
    const { deal, repA, repB } = await makeDealAndReps(10000);

    await withTenant(tenantId, async (db) => {
      const splitA = await addSplit(db, { tenantId, dealId: deal.id, repUserId: repA.id, percent: 100, actorId: "test" });
      await removeSplit(db, { tenantId, dealId: deal.id, splitId: splitA.id, actorId: "test" });

      const splits = await listSplits(db, tenantId, deal.id);
      expect(splits).toHaveLength(0);

      // Now the full 100% is free again.
      await addSplit(db, { tenantId, dealId: deal.id, repUserId: repB.id, percent: 100, actorId: "test" });
    });
  });

  it("recalculateSplitAmounts resyncs stored amounts after the deal's own amount changes", async () => {
    tenantId = await createTestTenant();
    const { deal, repA } = await makeDealAndReps(10000);

    await withTenant(tenantId, async (db) => {
      const split = await addSplit(db, { tenantId, dealId: deal.id, repUserId: repA.id, percent: 50, actorId: "test" });
      expect((split.properties as Record<string, unknown>).amount).toBe(5000);

      // Deal amount edited directly (the plain property-update path) - the
      // split's stored amount goes stale until recalculateSplitAmounts runs.
      await db.crmRecord.update({ where: { id: deal.id }, data: { properties: { name: "Test deal", amount: 20000, currency: "USD" } } });

      const resynced = await recalculateSplitAmounts(db, { tenantId, dealId: deal.id, actorId: "test" });
      expect((resynced[0].properties as Record<string, unknown>).amount).toBe(10000);
    });
  });
});
