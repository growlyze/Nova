import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { createPipeline, addStage } from "../pipelines/pipelinesService.js";
import { listGoalsWithProgress } from "./goalsService.js";

const dbAvailable = await isDbAvailable();
const VIEWER = { isAdminOrOwner: true, teamIds: [] as string[] };

describe.skipIf(!dbAvailable)("goals", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  async function makeUser(email: string) {
    return withTenant(tenantId, (db) =>
      db.user.create({ data: { tenantId, email, name: email, role: "member", passwordHash: "x" } }),
    );
  }

  async function makeGoal(params: {
    name: string;
    metric: string;
    targetValue: number;
    periodStart: string;
    periodEnd: string;
    assignedUserId?: string;
  }) {
    return withTenant(tenantId, async (db) => {
      const type = await getObjectTypeByName(db, tenantId, "goal");
      return createRecord(db, {
        tenantId,
        objectTypeId: type.id,
        properties: {
          name: params.name,
          metric: params.metric,
          target_value: params.targetValue,
          period_start: params.periodStart,
          period_end: params.periodEnd,
          ...(params.assignedUserId ? { assigned_user_id: params.assignedUserId } : {}),
        },
        actorType: "USER",
        actorId: "test",
      });
    });
  }

  async function makeDeal(params: { amount: number; stageId: string; closeDate: string; createdBy: string }) {
    return withTenant(tenantId, async (db) => {
      const type = await getObjectTypeByName(db, tenantId, "deal");
      return createRecord(db, {
        tenantId,
        objectTypeId: type.id,
        properties: { name: "Test deal", amount: params.amount, stage_id: params.stageId, close_date: params.closeDate },
        actorType: "USER",
        actorId: params.createdBy,
      });
    });
  }

  it("counts and sums only closed-won deals within the goal's period, attributed to the assigned user", async () => {
    tenantId = await createTestTenant();
    const rep1 = await makeUser("rep1@example.com");
    const rep2 = await makeUser("rep2@example.com");
    const pipeline = await withTenant(tenantId, (db) =>
      createPipeline(db, { tenantId, objectTypeName: "deal", name: "Sales", actorType: "USER", actorId: rep1.id }),
    );
    const openStage = await withTenant(tenantId, (db) =>
      addStage(db, { tenantId, pipelineId: pipeline.id, name: "Open", order: 0, probability: 0.5 }),
    );
    const closedWonStage = await withTenant(tenantId, (db) =>
      addStage(db, { tenantId, pipelineId: pipeline.id, name: "Closed won", order: 1, probability: 1, isClosedWon: true }),
    );

    // In period, closed-won, rep1 - counts.
    await makeDeal({ amount: 100, stageId: closedWonStage.id, closeDate: "2027-03-10", createdBy: rep1.id });
    await makeDeal({ amount: 50, stageId: closedWonStage.id, closeDate: "2027-03-20", createdBy: rep1.id });
    // Still open - should NOT count even though in period.
    await makeDeal({ amount: 999, stageId: openStage.id, closeDate: "2027-03-15", createdBy: rep1.id });
    // Closed-won but outside the period - should NOT count.
    await makeDeal({ amount: 999, stageId: closedWonStage.id, closeDate: "2027-05-01", createdBy: rep1.id });
    // Closed-won, in period, but a different rep - should NOT count toward rep1's goal.
    await makeDeal({ amount: 999, stageId: closedWonStage.id, closeDate: "2027-03-12", createdBy: rep2.id });

    await makeGoal({
      name: "Q1 deals",
      metric: "deals_closed_count",
      targetValue: 2,
      periodStart: "2027-03-01",
      periodEnd: "2027-03-31",
      assignedUserId: rep1.id,
    });
    await makeGoal({
      name: "Q1 revenue",
      metric: "deals_closed_revenue",
      targetValue: 200,
      periodStart: "2027-03-01",
      periodEnd: "2027-03-31",
      assignedUserId: rep1.id,
    });

    const goals = await withTenant(tenantId, (db) => listGoalsWithProgress(db, tenantId, VIEWER));
    const countGoal = goals.find((g) => g.name === "Q1 deals")!;
    const revenueGoal = goals.find((g) => g.name === "Q1 revenue")!;

    expect(countGoal.currentValue).toBe(2);
    expect(countGoal.progressPercent).toBe(100);
    expect(revenueGoal.currentValue).toBe(150);
    expect(revenueGoal.progressPercent).toBe(75);
  });

  it("a goal with no assigned user sums across every user in the tenant", async () => {
    tenantId = await createTestTenant();
    const rep1 = await makeUser("rep1@example.com");
    const rep2 = await makeUser("rep2@example.com");
    const pipeline = await withTenant(tenantId, (db) =>
      createPipeline(db, { tenantId, objectTypeName: "deal", name: "Sales", actorType: "USER", actorId: rep1.id }),
    );
    const closedWonStage = await withTenant(tenantId, (db) =>
      addStage(db, { tenantId, pipelineId: pipeline.id, name: "Closed won", order: 0, probability: 1, isClosedWon: true }),
    );

    await makeDeal({ amount: 100, stageId: closedWonStage.id, closeDate: "2027-03-10", createdBy: rep1.id });
    await makeDeal({ amount: 50, stageId: closedWonStage.id, closeDate: "2027-03-20", createdBy: rep2.id });

    await makeGoal({
      name: "Company-wide deals",
      metric: "deals_closed_count",
      targetValue: 2,
      periodStart: "2027-03-01",
      periodEnd: "2027-03-31",
    });

    const goals = await withTenant(tenantId, (db) => listGoalsWithProgress(db, tenantId, VIEWER));
    const goal = goals.find((g) => g.name === "Company-wide deals")!;
    expect(goal.currentValue).toBe(2);
  });

  it("converts closed-won revenue into the tenant's base currency before summing", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      const currencyType = await getObjectTypeByName(db, tenantId, "currency");
      await createRecord(db, {
        tenantId,
        objectTypeId: currencyType.id,
        properties: { code: "USD", name: "US Dollar", rate_to_base: 1, is_base: true },
        actorType: "USER",
        actorId: "test",
      });
      await createRecord(db, {
        tenantId,
        objectTypeId: currencyType.id,
        properties: { code: "EUR", name: "Euro", rate_to_base: 1.08, is_base: false },
        actorType: "USER",
        actorId: "test",
      });
    });

    const rep1 = await makeUser("rep1@example.com");
    const pipeline = await withTenant(tenantId, (db) =>
      createPipeline(db, { tenantId, objectTypeName: "deal", name: "Sales", actorType: "USER", actorId: rep1.id }),
    );
    const closedWonStage = await withTenant(tenantId, (db) =>
      addStage(db, { tenantId, pipelineId: pipeline.id, name: "Closed won", order: 0, probability: 1, isClosedWon: true }),
    );

    await withTenant(tenantId, async (db) => {
      const type = await getObjectTypeByName(db, tenantId, "deal");
      await createRecord(db, {
        tenantId,
        objectTypeId: type.id,
        properties: { name: "EUR deal", amount: 100, currency: "EUR", stage_id: closedWonStage.id, close_date: "2027-03-10" },
        actorType: "USER",
        actorId: rep1.id,
      });
    });

    await makeGoal({
      name: "Revenue",
      metric: "deals_closed_revenue",
      targetValue: 100,
      periodStart: "2027-03-01",
      periodEnd: "2027-03-31",
      assignedUserId: rep1.id,
    });

    const goals = await withTenant(tenantId, (db) => listGoalsWithProgress(db, tenantId, VIEWER));
    const goal = goals.find((g) => g.name === "Revenue")!;
    expect(goal.currentValue).toBeCloseTo(108, 5);
  });

  it("counts new contacts created in the period, attributed to the assigned user", async () => {
    tenantId = await createTestTenant();
    const rep1 = await makeUser("rep1@example.com");
    const rep2 = await makeUser("rep2@example.com");
    await withTenant(tenantId, async (db) => {
      const type = await getObjectTypeByName(db, tenantId, "contact");
      await createRecord(db, {
        tenantId,
        objectTypeId: type.id,
        properties: { first_name: "A", last_name: "One" },
        actorType: "USER",
        actorId: rep1.id,
      });
      await createRecord(db, {
        tenantId,
        objectTypeId: type.id,
        properties: { first_name: "B", last_name: "Two" },
        actorType: "USER",
        actorId: rep2.id,
      });
    });

    const today = new Date();
    const periodStart = new Date(today.getTime() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const periodEnd = new Date(today.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    await makeGoal({
      name: "New contacts - rep 1",
      metric: "new_contacts_count",
      targetValue: 1,
      periodStart,
      periodEnd,
      assignedUserId: rep1.id,
    });

    const goals = await withTenant(tenantId, (db) => listGoalsWithProgress(db, tenantId, VIEWER));
    const goal = goals.find((g) => g.name === "New contacts - rep 1")!;
    expect(goal.currentValue).toBe(1);
  });
});
