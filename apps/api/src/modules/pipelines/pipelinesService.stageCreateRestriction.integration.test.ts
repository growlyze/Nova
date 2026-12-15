import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { addStage, assertStageAllowsCreate, createPipeline, StageNotAllowedForCreateError, updateStageIsCreateStage } from "./pipelinesService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("stage-entry restriction for pipelines (added 2026-12-15)", () => {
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
    const closedWonStage = await withTenant(tenantId, (db) =>
      addStage(db, { tenantId, pipelineId: pipeline.id, name: "Closed Won", order: 1, probability: 1, isClosedWon: true, isCreateStage: false }),
    );
    return { pipeline, openStage, closedWonStage };
  }

  it("allows creating directly into a stage with isCreateStage true (default)", async () => {
    const { openStage } = await setup();
    await expect(
      withTenant(tenantId, (db) => assertStageAllowsCreate(db, { tenantId, objectTypeName: "deal", stageId: openStage.id })),
    ).resolves.toBeUndefined();
  });

  it("rejects creating directly into a stage with isCreateStage false", async () => {
    const { closedWonStage } = await setup();
    await expect(
      withTenant(tenantId, (db) => assertStageAllowsCreate(db, { tenantId, objectTypeName: "deal", stageId: closedWonStage.id })),
    ).rejects.toThrow(StageNotAllowedForCreateError);
  });

  it("is a no-op for a stage_id that doesn't resolve to a real stage on this object type", async () => {
    await setup();
    await expect(
      withTenant(tenantId, (db) => assertStageAllowsCreate(db, { tenantId, objectTypeName: "deal", stageId: "00000000-0000-0000-0000-000000000000" })),
    ).resolves.toBeUndefined();
  });

  it("updateStageIsCreateStage can flip the restriction off again", async () => {
    const { closedWonStage } = await setup();
    await withTenant(tenantId, (db) => updateStageIsCreateStage(db, { tenantId, stageId: closedWonStage.id, isCreateStage: true }));
    await expect(
      withTenant(tenantId, (db) => assertStageAllowsCreate(db, { tenantId, objectTypeName: "deal", stageId: closedWonStage.id })),
    ).resolves.toBeUndefined();
  });
});
