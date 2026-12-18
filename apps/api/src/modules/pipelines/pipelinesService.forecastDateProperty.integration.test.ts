import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { createProperty } from "../properties/propertiesService.js";
import { addStage, createPipeline, getForecastReport } from "./pipelinesService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("getForecastReport - configurable forecast date field", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  async function makeDeal(amount: number, stageId: string, properties: Record<string, unknown>) {
    return withTenant(tenantId, async (db) => {
      const type = await getObjectTypeByName(db, tenantId, "deal");
      return createRecord(db, {
        tenantId,
        objectTypeId: type.id,
        properties: { name: "Test deal", amount, stage_id: stageId, ...properties },
        actorType: "USER",
        actorId: "test",
      });
    });
  }

  it("defaults to bucketing by close_date (unchanged behavior)", async () => {
    tenantId = await createTestTenant();
    const pipeline = await withTenant(tenantId, (db) =>
      createPipeline(db, { tenantId, objectTypeName: "deal", name: "Test pipeline", actorType: "USER", actorId: "test" }),
    );
    const open = await withTenant(tenantId, (db) =>
      addStage(db, { tenantId, pipelineId: pipeline.id, name: "Open", order: 0, probability: 0.5 }),
    );
    await makeDeal(100, open.id, { close_date: "2027-03-15T00:00:00.000Z" });

    const forecast = await withTenant(tenantId, (db) => getForecastReport(db, { tenantId, pipelineId: pipeline.id }));
    expect(forecast.dateProperty).toBe("close_date");
    expect(forecast.months).toEqual([{ month: "2027-03", totalValue: 100, weightedValue: 50, count: 1 }]);
  });

  it("buckets by a different DATE property when dateProperty is given, ignoring close_date entirely", async () => {
    tenantId = await createTestTenant();
    const dealType = await withTenant(tenantId, (db) => getObjectTypeByName(db, tenantId, "deal"));
    await withTenant(tenantId, (db) =>
      createProperty(db, {
        tenantId,
        objectTypeId: dealType.id,
        name: "contract_start_date",
        label: "Contract start date",
        fieldType: "DATE",
      }),
    );

    const pipeline = await withTenant(tenantId, (db) =>
      createPipeline(db, { tenantId, objectTypeName: "deal", name: "Test pipeline", actorType: "USER", actorId: "test" }),
    );
    const open = await withTenant(tenantId, (db) =>
      addStage(db, { tenantId, pipelineId: pipeline.id, name: "Open", order: 0, probability: 1 }),
    );
    // close_date lands in March, but contract_start_date (the field being
    // requested) lands in June - the report must follow the requested
    // field, not fall back to close_date.
    await makeDeal(100, open.id, { close_date: "2027-03-15T00:00:00.000Z", contract_start_date: "2027-06-01T00:00:00.000Z" });

    const forecast = await withTenant(tenantId, (db) =>
      getForecastReport(db, { tenantId, pipelineId: pipeline.id, dateProperty: "contract_start_date" }),
    );
    expect(forecast.dateProperty).toBe("contract_start_date");
    expect(forecast.months).toEqual([{ month: "2027-06", totalValue: 100, weightedValue: 100, count: 1 }]);
  });

  it("skips a deal missing the requested dateProperty, even if close_date is set", async () => {
    tenantId = await createTestTenant();
    const dealType = await withTenant(tenantId, (db) => getObjectTypeByName(db, tenantId, "deal"));
    await withTenant(tenantId, (db) =>
      createProperty(db, {
        tenantId,
        objectTypeId: dealType.id,
        name: "contract_start_date",
        label: "Contract start date",
        fieldType: "DATE",
      }),
    );

    const pipeline = await withTenant(tenantId, (db) =>
      createPipeline(db, { tenantId, objectTypeName: "deal", name: "Test pipeline", actorType: "USER", actorId: "test" }),
    );
    const open = await withTenant(tenantId, (db) =>
      addStage(db, { tenantId, pipelineId: pipeline.id, name: "Open", order: 0, probability: 1 }),
    );
    await makeDeal(100, open.id, { close_date: "2027-03-15T00:00:00.000Z" }); // no contract_start_date

    const forecast = await withTenant(tenantId, (db) =>
      getForecastReport(db, { tenantId, pipelineId: pipeline.id, dateProperty: "contract_start_date" }),
    );
    expect(forecast.months).toEqual([]);
  });
});
