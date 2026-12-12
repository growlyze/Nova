import { afterEach, describe, expect, it } from "vitest";
import { withTenant, type TenantDb } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { listWorkflowRuns } from "./workflowRunsService.js";
import { processAllDueDateTriggers } from "./dateTriggerProcessor.js";

const dbAvailable = await isDbAvailable();

/** Same minimal direct-db workflow setup as workflowDelayProcessor's own
 * tests - "date_reached" workflows are never created isActive:false by
 * workflowsService.createWorkflow in production, but these tests need an
 * active one to exercise the poller directly. */
async function createDateWorkflow(
  db: TenantDb,
  params: { tenantId: string; triggerObjectType: string; triggerConfig: { propertyName: string; offsetDays: number } },
) {
  const workflow = await db.workflowDefinition.create({
    data: {
      tenantId: params.tenantId,
      name: "Test date-based workflow",
      triggerObjectType: params.triggerObjectType,
      triggerEvent: "date_reached",
      triggerConfig: params.triggerConfig,
      isActive: true,
    },
  });
  await db.workflowAction.create({
    data: {
      workflowId: workflow.id,
      order: 0,
      actionType: "update_property",
      config: { propertyName: "priority", value: "high" },
      scopeConfig: { target: "self" },
    },
  });
  return workflow;
}

describe.skipIf(!dbAvailable)("workflow trigger: date_reached (background poller)", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  // Longer timeout on every test in this file: processAllDueDateTriggers
  // scans every tenant in the database (same no-job-queue pattern as
  // processAllDueWorkflowDelays, see docs/ROADMAP.md) - under the full
  // suite's concurrent test-tenant load this can run past vitest's 5s
  // default, same as workflowDelayProcessor.integration.test.ts's own tests.
  it("fires N days before the configured date property, on exactly that day", async () => {
    tenantId = await createTestTenant();
    const { workflowId, dealId } = await withTenant(tenantId, async (db) => {
      const dealType = await getObjectTypeByName(db, tenantId, "deal");
      const workflow = await createDateWorkflow(db, {
        tenantId,
        triggerObjectType: "deal",
        triggerConfig: { propertyName: "close_date", offsetDays: -5 },
      });
      const deal = await createRecord(db, {
        tenantId,
        objectTypeId: dealType.id,
        properties: { name: "Renewal deal", close_date: "2026-01-20" },
        actorType: "USER",
        actorId: "u1",
      });
      return { workflowId: workflow.id, dealId: deal.id };
    });

    // A day before the fire date - must not fire yet.
    await processAllDueDateTriggers(new Date("2026-01-14T12:00:00Z"));
    let page = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(page.runs).toHaveLength(0);

    // Exactly 5 days before close_date (2026-01-20 - 5 = 2026-01-15).
    await processAllDueDateTriggers(new Date("2026-01-15T09:00:00Z"));
    page = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(page.runs).toHaveLength(1);
    expect(page.runs[0]).toMatchObject({ status: "SUCCESS" });

    const deal = await withTenant(tenantId, (db) => db.crmRecord.findUniqueOrThrow({ where: { id: dealId } }));
    expect((deal.properties as Record<string, unknown>).priority).toBe("high");
  }, 20000);

  it("fires on the day of the date property when offsetDays is 0", async () => {
    tenantId = await createTestTenant();
    const { workflowId } = await withTenant(tenantId, async (db) => {
      const dealType = await getObjectTypeByName(db, tenantId, "deal");
      const workflow = await createDateWorkflow(db, {
        tenantId,
        triggerObjectType: "deal",
        triggerConfig: { propertyName: "close_date", offsetDays: 0 },
      });
      await createRecord(db, {
        tenantId,
        objectTypeId: dealType.id,
        properties: { name: "Closing today", close_date: "2026-02-01" },
        actorType: "USER",
        actorId: "u1",
      });
      return { workflowId: workflow.id };
    });

    await processAllDueDateTriggers(new Date("2026-02-01T23:00:00Z"));
    const page = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(page.runs).toHaveLength(1);
  }, 20000);

  it("does not double-fire when the poller ticks more than once on the same matching day", async () => {
    tenantId = await createTestTenant();
    const { workflowId } = await withTenant(tenantId, async (db) => {
      const dealType = await getObjectTypeByName(db, tenantId, "deal");
      const workflow = await createDateWorkflow(db, {
        tenantId,
        triggerObjectType: "deal",
        triggerConfig: { propertyName: "close_date", offsetDays: -5 },
      });
      await createRecord(db, {
        tenantId,
        objectTypeId: dealType.id,
        properties: { name: "Renewal deal", close_date: "2026-01-20" },
        actorType: "USER",
        actorId: "u1",
      });
      return { workflowId: workflow.id };
    });

    // Same hourly-poller scenario as apps/api/src/index.ts - ticks several
    // times on the same calendar day.
    await processAllDueDateTriggers(new Date("2026-01-15T01:00:00Z"));
    await processAllDueDateTriggers(new Date("2026-01-15T09:00:00Z"));
    await processAllDueDateTriggers(new Date("2026-01-15T17:00:00Z"));

    const page = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(page.runs).toHaveLength(1);
  }, 20000);
});
