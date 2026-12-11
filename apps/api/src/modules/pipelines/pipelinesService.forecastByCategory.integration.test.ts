import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { addStage, createPipeline, getForecastByCategoryReport } from "./pipelinesService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("getForecastByCategoryReport", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  async function makeDeal(amount: number, stageId: string, forecastCategory?: string) {
    return withTenant(tenantId, async (db) => {
      const type = await getObjectTypeByName(db, tenantId, "deal");
      return createRecord(db, {
        tenantId,
        objectTypeId: type.id,
        properties: {
          name: "Test deal",
          amount,
          stage_id: stageId,
          ...(forecastCategory ? { forecast_category: forecastCategory } : {}),
        },
        actorType: "USER",
        actorId: "test",
      });
    });
  }

  it("buckets open deals by forecast_category, independent of stage probability, with unset deals in 'not_set'", async () => {
    tenantId = await createTestTenant();
    const pipeline = await withTenant(tenantId, (db) =>
      createPipeline(db, { tenantId, objectTypeName: "deal", name: "Test pipeline", actorType: "USER", actorId: "test" }),
    );
    const open = await withTenant(tenantId, (db) =>
      addStage(db, { tenantId, pipelineId: pipeline.id, name: "Open", order: 0, probability: 0.2 }),
    );
    const closedLost = await withTenant(tenantId, (db) =>
      addStage(db, { tenantId, pipelineId: pipeline.id, name: "Closed lost", order: 1, isClosedLost: true }),
    );

    // Marked "commit" despite a low-probability stage - the whole point of
    // this property being independent of stage.probability.
    await makeDeal(100, open.id, "commit");
    await makeDeal(50, open.id, "best_case");
    await makeDeal(25, open.id); // no forecast_category set
    await makeDeal(9999, closedLost.id, "commit"); // excluded: closed-lost

    const report = await withTenant(tenantId, (db) => getForecastByCategoryReport(db, { tenantId, pipelineId: pipeline.id }));

    const byCategory = Object.fromEntries(report.categories.map((c) => [c.category, c]));
    expect(byCategory.commit).toEqual({ category: "commit", totalValue: 100, count: 1 });
    expect(byCategory.best_case).toEqual({ category: "best_case", totalValue: 50, count: 1 });
    expect(byCategory.not_set).toEqual({ category: "not_set", totalValue: 25, count: 1 });
    expect(byCategory.pipeline).toEqual({ category: "pipeline", totalValue: 0, count: 0 });
    expect(byCategory.most_likely).toEqual({ category: "most_likely", totalValue: 0, count: 0 });
  });

  it("omits the 'not_set' bucket entirely when every open deal has a forecast_category", async () => {
    tenantId = await createTestTenant();
    const pipeline = await withTenant(tenantId, (db) =>
      createPipeline(db, { tenantId, objectTypeName: "deal", name: "Test pipeline", actorType: "USER", actorId: "test" }),
    );
    const open = await withTenant(tenantId, (db) =>
      addStage(db, { tenantId, pipelineId: pipeline.id, name: "Open", order: 0, probability: 0.5 }),
    );
    await makeDeal(100, open.id, "pipeline");

    const report = await withTenant(tenantId, (db) => getForecastByCategoryReport(db, { tenantId, pipelineId: pipeline.id }));
    expect(report.categories.some((c) => c.category === "not_set")).toBe(false);
    expect(report.categories).toHaveLength(4);
  });
});
