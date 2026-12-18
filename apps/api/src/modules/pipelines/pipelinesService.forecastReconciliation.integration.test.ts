import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { addStage, createPipeline, getForecastReconciliationReport } from "./pipelinesService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("getForecastReconciliationReport", () => {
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
        properties: { name: "Test deal", amount, stage_id: stageId, ...(forecastCategory ? { forecast_category: forecastCategory } : {}) },
        actorType: "USER",
        actorId: "test",
      });
    });
  }

  it("computes the stage-weighted total and the rep-committed total independently, with their delta", async () => {
    tenantId = await createTestTenant();
    const pipeline = await withTenant(tenantId, (db) =>
      createPipeline(db, { tenantId, objectTypeName: "deal", name: "Test pipeline", actorType: "USER", actorId: "test" }),
    );
    const open = await withTenant(tenantId, (db) =>
      addStage(db, { tenantId, pipelineId: pipeline.id, name: "Open", order: 0, probability: 0.5 }),
    );
    const closedLost = await withTenant(tenantId, (db) =>
      addStage(db, { tenantId, pipelineId: pipeline.id, name: "Closed lost", order: 1, isClosedLost: true }),
    );

    await makeDeal(100, open.id, "commit"); // stage-weighted 50, rep-committed 100
    await makeDeal(200, open.id, "best_case"); // stage-weighted 100, rep-committed 200
    await makeDeal(50, open.id, "pipeline"); // stage-weighted 25, rep-committed 0 (not commit/best_case)
    await makeDeal(9999, closedLost.id, "commit"); // excluded entirely: closed-lost

    const report = await withTenant(tenantId, (db) => getForecastReconciliationReport(db, { tenantId, pipelineId: pipeline.id }));

    expect(report.dealCount).toBe(3);
    expect(report.stageWeightedTotal).toBe(175); // 50 + 100 + 25
    expect(report.repCommittedTotal).toBe(300); // 100 + 200
    expect(report.delta).toBe(-125); // model is more conservative than what reps committed
  });

  it("reports an all-zero reconciliation when there are no open deals", async () => {
    tenantId = await createTestTenant();
    const pipeline = await withTenant(tenantId, (db) =>
      createPipeline(db, { tenantId, objectTypeName: "deal", name: "Test pipeline", actorType: "USER", actorId: "test" }),
    );

    const report = await withTenant(tenantId, (db) => getForecastReconciliationReport(db, { tenantId, pipelineId: pipeline.id }));
    expect(report).toMatchObject({ dealCount: 0, stageWeightedTotal: 0, repCommittedTotal: 0, delta: 0 });
  });
});
