import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { addStage, createPipeline, getForecastReport, getPipelineReport } from "./pipelinesService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("pipeline reports - multi-currency", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  async function makeCurrency(code: string, rateToBase: number, isBase: boolean) {
    return withTenant(tenantId, async (db) => {
      const type = await getObjectTypeByName(db, tenantId, "currency");
      return createRecord(db, {
        tenantId,
        objectTypeId: type.id,
        properties: { code, name: code, rate_to_base: rateToBase, is_base: isBase },
        actorType: "USER",
        actorId: "test",
      });
    });
  }

  async function makeDeal(amount: number, currency: string | undefined, stageId: string, closeDate?: string) {
    return withTenant(tenantId, async (db) => {
      const type = await getObjectTypeByName(db, tenantId, "deal");
      return createRecord(db, {
        tenantId,
        objectTypeId: type.id,
        properties: { name: "Test deal", amount, stage_id: stageId, ...(currency ? { currency } : {}), ...(closeDate ? { close_date: closeDate } : {}) },
        actorType: "USER",
        actorId: "test",
      });
    });
  }

  it("converts each deal's amount to the base currency before summing a pipeline stage", async () => {
    tenantId = await createTestTenant();
    await makeCurrency("USD", 1, true);
    await makeCurrency("EUR", 1.08, false);

    const pipeline = await withTenant(tenantId, (db) =>
      createPipeline(db, { tenantId, objectTypeName: "deal", name: "Test pipeline", actorType: "USER", actorId: "test" }),
    );
    const stage = await addStage(await withTenant(tenantId, (db) => Promise.resolve(db)) as never, {} as never).catch(() => null);
    // addStage needs a real db handle - build it inline below instead.
    void stage;

    const createdStage = await withTenant(tenantId, (db) => addStage(db, { tenantId, pipelineId: pipeline.id, name: "Open", order: 0, probability: 0.5 }));

    await makeDeal(100, "USD", createdStage.id); // -> 100 base
    await makeDeal(100, "EUR", createdStage.id); // -> 108 base
    await makeDeal(50, undefined, createdStage.id); // no currency set -> treated as 50 base

    const report = await withTenant(tenantId, (db) => getPipelineReport(db, { tenantId, pipelineId: pipeline.id }));
    expect(report.totalValue).toBeCloseTo(258, 5);
    expect(report.totalWeightedValue).toBeCloseTo(129, 5);
  });

  it("converts each deal's amount to the base currency before bucketing the forecast by month", async () => {
    tenantId = await createTestTenant();
    await makeCurrency("USD", 1, true);
    await makeCurrency("EUR", 1.08, false);

    const pipeline = await withTenant(tenantId, (db) =>
      createPipeline(db, { tenantId, objectTypeName: "deal", name: "Test pipeline", actorType: "USER", actorId: "test" }),
    );
    const stage = await withTenant(tenantId, (db) =>
      addStage(db, { tenantId, pipelineId: pipeline.id, name: "Open", order: 0, probability: 1, isClosedWon: true }),
    );

    await makeDeal(100, "USD", stage.id, "2027-03-15T00:00:00.000Z");
    await makeDeal(100, "EUR", stage.id, "2027-03-20T00:00:00.000Z");

    const forecast = await withTenant(tenantId, (db) => getForecastReport(db, { tenantId, pipelineId: pipeline.id }));
    expect(forecast.months).toHaveLength(1);
    expect(forecast.months[0].totalValue).toBeCloseTo(208, 5);
  });
});
