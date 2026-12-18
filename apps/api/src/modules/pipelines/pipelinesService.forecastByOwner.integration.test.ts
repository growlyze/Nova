import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { addStage, createPipeline, getForecastByOwnerReport } from "./pipelinesService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("getForecastByOwnerReport", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  async function makeUser(email: string) {
    return withTenant(tenantId, (db) => db.user.create({ data: { tenantId, email, name: email, role: "member" } }));
  }

  async function makeDeal(amount: number, stageId: string, ownerId?: string) {
    return withTenant(tenantId, async (db) => {
      const type = await getObjectTypeByName(db, tenantId, "deal");
      return createRecord(db, {
        tenantId,
        objectTypeId: type.id,
        properties: { name: "Test deal", amount, stage_id: stageId, ...(ownerId ? { owner_id: ownerId } : {}) },
        actorType: "USER",
        actorId: "test",
      });
    });
  }

  it("lists every team member even with zero pipeline, and excludes deals owned by non-members", async () => {
    tenantId = await createTestTenant();
    const repWithDeals = await makeUser("rep-with-deals@example.com");
    const repWithNoDeals = await makeUser("rep-with-no-deals@example.com");
    const outsider = await makeUser("outsider@example.com");

    const team = await withTenant(tenantId, (db) => db.team.create({ data: { tenantId, name: "Sales Team" } }));
    await withTenant(tenantId, (db) =>
      db.teamMembership.createMany({
        data: [
          { tenantId, teamId: team.id, userId: repWithDeals.id },
          { tenantId, teamId: team.id, userId: repWithNoDeals.id },
        ],
      }),
    );

    const pipeline = await withTenant(tenantId, (db) =>
      createPipeline(db, { tenantId, objectTypeName: "deal", name: "Test pipeline", actorType: "USER", actorId: "test" }),
    );
    const open = await withTenant(tenantId, (db) =>
      addStage(db, { tenantId, pipelineId: pipeline.id, name: "Open", order: 0, probability: 0.5 }),
    );
    const closedWon = await withTenant(tenantId, (db) =>
      addStage(db, { tenantId, pipelineId: pipeline.id, name: "Closed won", order: 1, isClosedWon: true }),
    );

    await makeDeal(100, open.id, repWithDeals.id);
    await makeDeal(200, closedWon.id, repWithDeals.id);
    await makeDeal(9999, open.id, outsider.id); // not a team member - excluded from this roll-up

    const report = await withTenant(tenantId, (db) => getForecastByOwnerReport(db, { tenantId, pipelineId: pipeline.id, teamId: team.id }));

    const byName = Object.fromEntries(report.owners.map((o) => [o.userId, o]));
    expect(byName[repWithDeals.id]).toMatchObject({ totalValue: 300, weightedValue: 250, count: 2, hasPipeline: true });
    expect(byName[repWithNoDeals.id]).toMatchObject({ totalValue: 0, weightedValue: 0, count: 0, hasPipeline: false });
    expect(report.owners).toHaveLength(2);
    expect(report.teamTotal).toEqual({ totalValue: 300, weightedValue: 250, count: 2 });
  });

  it("returns an empty owners list for a team with no members", async () => {
    tenantId = await createTestTenant();
    const team = await withTenant(tenantId, (db) => db.team.create({ data: { tenantId, name: "Empty Team" } }));
    const pipeline = await withTenant(tenantId, (db) =>
      createPipeline(db, { tenantId, objectTypeName: "deal", name: "Test pipeline", actorType: "USER", actorId: "test" }),
    );

    const report = await withTenant(tenantId, (db) => getForecastByOwnerReport(db, { tenantId, pipelineId: pipeline.id, teamId: team.id }));
    expect(report.owners).toEqual([]);
    expect(report.teamTotal).toEqual({ totalValue: 0, weightedValue: 0, count: 0 });
  });
});
