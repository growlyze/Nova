import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { addStage, createPipeline, getMrrByMonthReport } from "./pipelinesService.js";

const dbAvailable = await isDbAvailable();

function monthsAgoISODate(n: number): string {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - n, 15)).toISOString().slice(0, 10);
}

function monthKey(monthsAgo: number): string {
  const now = new Date();
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsAgo, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

describe.skipIf(!dbAvailable)("getMrrByMonthReport", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  async function makeDeal(props: Record<string, unknown>) {
    return withTenant(tenantId, async (db) => {
      const type = await getObjectTypeByName(db, tenantId, "deal");
      return createRecord(db, { tenantId, objectTypeId: type.id, properties: { name: "Test deal", ...props }, actorType: "USER", actorId: "test" });
    });
  }

  it("counts a closed-won deal's recurring revenue from its close month through the current month", async () => {
    tenantId = await createTestTenant();
    const pipeline = await withTenant(tenantId, (db) =>
      createPipeline(db, { tenantId, objectTypeName: "deal", name: "Test pipeline", actorType: "USER", actorId: "test" }),
    );
    const won = await withTenant(tenantId, (db) =>
      addStage(db, { tenantId, pipelineId: pipeline.id, name: "Closed won", order: 0, isClosedWon: true }),
    );
    await makeDeal({ stage_id: won.id, close_date: monthsAgoISODate(2), recurring_revenue_amount: 100 });

    const report = await withTenant(tenantId, (db) => getMrrByMonthReport(db, { tenantId, pipelineId: pipeline.id }));
    const byMonth = Object.fromEntries(report.months.map((m) => [m.month, m]));

    expect(byMonth[monthKey(2)]).toEqual({ month: monthKey(2), mrr: 100, count: 1, arr: 1200 });
    expect(byMonth[monthKey(1)]).toEqual({ month: monthKey(1), mrr: 100, count: 1, arr: 1200 });
    expect(byMonth[monthKey(0)]).toEqual({ month: monthKey(0), mrr: 100, count: 1, arr: 1200 });
    expect(report.months).toHaveLength(3);
  });

  it("stops counting from the month of recurring_revenue_inactive_date onward", async () => {
    tenantId = await createTestTenant();
    const pipeline = await withTenant(tenantId, (db) =>
      createPipeline(db, { tenantId, objectTypeName: "deal", name: "Test pipeline", actorType: "USER", actorId: "test" }),
    );
    const won = await withTenant(tenantId, (db) =>
      addStage(db, { tenantId, pipelineId: pipeline.id, name: "Closed won", order: 0, isClosedWon: true }),
    );
    await makeDeal({
      stage_id: won.id,
      close_date: monthsAgoISODate(3),
      recurring_revenue_amount: 50,
      recurring_revenue_inactive_date: monthsAgoISODate(1),
    });

    const report = await withTenant(tenantId, (db) => getMrrByMonthReport(db, { tenantId, pipelineId: pipeline.id }));
    const months = report.months.map((m) => m.month);

    expect(months).toContain(monthKey(3));
    expect(months).toContain(monthKey(2));
    expect(months).not.toContain(monthKey(1));
    expect(months).not.toContain(monthKey(0));
  });

  it("excludes open deals, closed-lost deals, and closed-won deals with no recurring revenue set", async () => {
    tenantId = await createTestTenant();
    const pipeline = await withTenant(tenantId, (db) =>
      createPipeline(db, { tenantId, objectTypeName: "deal", name: "Test pipeline", actorType: "USER", actorId: "test" }),
    );
    const open = await withTenant(tenantId, (db) => addStage(db, { tenantId, pipelineId: pipeline.id, name: "Open", order: 0 }));
    const lost = await withTenant(tenantId, (db) =>
      addStage(db, { tenantId, pipelineId: pipeline.id, name: "Closed lost", order: 1, isClosedLost: true }),
    );
    const won = await withTenant(tenantId, (db) =>
      addStage(db, { tenantId, pipelineId: pipeline.id, name: "Closed won", order: 2, isClosedWon: true }),
    );

    await makeDeal({ stage_id: open.id, close_date: monthsAgoISODate(0), recurring_revenue_amount: 100 });
    await makeDeal({ stage_id: lost.id, close_date: monthsAgoISODate(0), recurring_revenue_amount: 100 });
    await makeDeal({ stage_id: won.id, close_date: monthsAgoISODate(0), amount: 5000 }); // one-off only, no recurring revenue

    const report = await withTenant(tenantId, (db) => getMrrByMonthReport(db, { tenantId, pipelineId: pipeline.id }));
    expect(report.months).toHaveLength(0);
  });
});
