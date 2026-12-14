import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { addStage, createPipeline, moveRecordToStage, StageRequiredPropertiesError, updateStageRequiredProperties } from "./pipelinesService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("required properties per pipeline stage (added 2026-12-14)", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  async function setup() {
    tenantId = await createTestTenant();
    const pipeline = await withTenant(tenantId, (db) =>
      createPipeline(db, { tenantId, objectTypeName: "deal", name: "Test pipeline", actorType: "USER", actorId: "test" }),
    );
    const openStage = await withTenant(tenantId, (db) => addStage(db, { tenantId, pipelineId: pipeline.id, name: "Open", order: 0, probability: 0.2 }));
    const gatedStage = await withTenant(tenantId, (db) =>
      addStage(db, { tenantId, pipelineId: pipeline.id, name: "Qualified", order: 1, probability: 0.5, requiredProperties: ["amount"] }),
    );
    const deal = await withTenant(tenantId, async (db) => {
      const type = await getObjectTypeByName(db, tenantId, "deal");
      return createRecord(db, {
        tenantId,
        objectTypeId: type.id,
        properties: { name: "Test deal", stage_id: openStage.id, pipeline_id: pipeline.id },
        actorType: "USER",
        actorId: "test",
      });
    });
    return { pipeline, openStage, gatedStage, deal };
  }

  it("blocks moving into a gated stage when a required property is missing, without changing the record", async () => {
    const { gatedStage, deal } = await setup();

    await expect(
      withTenant(tenantId, (db) =>
        moveRecordToStage(db, { tenantId, objectTypeName: "deal", recordId: deal.id, stageId: gatedStage.id, actorType: "USER", actorId: "test" }),
      ),
    ).rejects.toThrow(StageRequiredPropertiesError);

    const unchanged = await withTenant(tenantId, (db) => db.crmRecord.findFirstOrThrow({ where: { id: deal.id } }));
    expect((unchanged.properties as Record<string, unknown>).stage_id).not.toBe(gatedStage.id);
  });

  it("includes the missing property's label in the error message", async () => {
    const { gatedStage, deal } = await setup();

    await expect(
      withTenant(tenantId, (db) =>
        moveRecordToStage(db, { tenantId, objectTypeName: "deal", recordId: deal.id, stageId: gatedStage.id, actorType: "USER", actorId: "test" }),
      ),
    ).rejects.toThrow(/Amount/i);
  });

  it("allows the move when the record already has the required property set", async () => {
    const { gatedStage, deal } = await setup();
    await withTenant(tenantId, (db) =>
      db.crmRecord.update({ where: { id: deal.id }, data: { properties: { name: "Test deal", stage_id: null, pipeline_id: null, amount: 5000 } } }),
    );

    const moved = await withTenant(tenantId, (db) =>
      moveRecordToStage(db, { tenantId, objectTypeName: "deal", recordId: deal.id, stageId: gatedStage.id, actorType: "USER", actorId: "test" }),
    );
    expect((moved.properties as Record<string, unknown>).stage_id).toBe(gatedStage.id);
  });

  it("allows the move when the missing property is supplied in the same call via `properties`", async () => {
    const { gatedStage, deal } = await setup();

    const moved = await withTenant(tenantId, (db) =>
      moveRecordToStage(db, {
        tenantId,
        objectTypeName: "deal",
        recordId: deal.id,
        stageId: gatedStage.id,
        properties: { amount: 7500 },
        actorType: "USER",
        actorId: "test",
      }),
    );
    expect((moved.properties as Record<string, unknown>).stage_id).toBe(gatedStage.id);
    expect((moved.properties as Record<string, unknown>).amount).toBe(7500);
  });

  it("moves freely into an ungated stage regardless of missing properties (regression)", async () => {
    const { openStage, gatedStage, deal } = await setup();
    await withTenant(tenantId, (db) =>
      moveRecordToStage(db, { tenantId, objectTypeName: "deal", recordId: deal.id, stageId: gatedStage.id, properties: { amount: 100 }, actorType: "USER", actorId: "test" }),
    );

    const moved = await withTenant(tenantId, (db) =>
      moveRecordToStage(db, { tenantId, objectTypeName: "deal", recordId: deal.id, stageId: openStage.id, actorType: "USER", actorId: "test" }),
    );
    expect((moved.properties as Record<string, unknown>).stage_id).toBe(openStage.id);
  });

  it("updateStageRequiredProperties can set and then clear a stage's gate", async () => {
    const { openStage, deal } = await setup();

    await withTenant(tenantId, (db) => updateStageRequiredProperties(db, { tenantId, stageId: openStage.id, requiredProperties: ["amount"] }));

    await expect(
      withTenant(tenantId, (db) =>
        moveRecordToStage(db, { tenantId, objectTypeName: "deal", recordId: deal.id, stageId: openStage.id, actorType: "USER", actorId: "test" }),
      ),
    ).rejects.toThrow(StageRequiredPropertiesError);

    await withTenant(tenantId, (db) => updateStageRequiredProperties(db, { tenantId, stageId: openStage.id, requiredProperties: null }));

    const moved = await withTenant(tenantId, (db) =>
      moveRecordToStage(db, { tenantId, objectTypeName: "deal", recordId: deal.id, stageId: openStage.id, actorType: "USER", actorId: "test" }),
    );
    expect((moved.properties as Record<string, unknown>).stage_id).toBe(openStage.id);
  });
});
