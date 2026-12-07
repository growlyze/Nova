import { afterEach, describe, expect, it } from "vitest";
import { withTenant, type TenantDb } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { getWorkflowRun, listWorkflowRuns } from "./workflowRunsService.js";
import { processAllDueWorkflowDelays } from "./workflowDelayProcessor.js";

const dbAvailable = await isDbAvailable();

/** Same minimal direct-db workflow setup as workflowRuns.integration.test.ts -
 * bypasses workflowsService.createWorkflow (starts inactive by design) since
 * these tests need an active workflow to trigger via a real createRecord. */
async function createActiveWorkflow(
  db: TenantDb,
  params: {
    tenantId: string;
    triggerObjectType: string;
    triggerEvent: "record_created" | "property_changed";
    actions: { actionType: string; config: unknown }[];
  },
) {
  const workflow = await db.workflowDefinition.create({
    data: {
      tenantId: params.tenantId,
      name: "Test delay workflow",
      triggerObjectType: params.triggerObjectType,
      triggerEvent: params.triggerEvent,
      isActive: true,
    },
  });
  for (const [order, action] of params.actions.entries()) {
    await db.workflowAction.create({
      data: {
        workflowId: workflow.id,
        order,
        actionType: action.actionType,
        config: action.config as object,
        scopeConfig: { target: "self" },
      },
    });
  }
  return workflow;
}

describe.skipIf(!dbAvailable)("workflow delay action", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("pauses the run at a delay action (not running anything after it), then the poller resumes and completes it once resumeAt has passed", async () => {
    // Longer timeout: processAllDueWorkflowDelays scans every tenant in the
    // database (same no-job-queue pattern as processAllDueEmailSequences,
    // see docs/ROADMAP.md) - under the full suite's concurrent test-tenant
    // load this can run past vitest's 5s default, same as the pre-existing
    // flaky sequencesService.integration.test.ts backoff test.
    tenantId = await createTestTenant();
    const { workflowId, recordId } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const workflow = await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        triggerEvent: "record_created",
        actions: [
          { actionType: "update_property", config: { propertyName: "stage", value: "before_delay" } },
          { actionType: "delay", config: { durationHours: 4 } },
          { actionType: "update_property", config: { propertyName: "stage", value: "after_delay" } },
        ],
      });
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane" },
        actorType: "USER",
        actorId: "u1",
      });
      return { workflowId: workflow.id, recordId: record.id };
    });

    // Immediately after creation: paused at the delay, third action never ran.
    const beforeResume = await withTenant(tenantId, async (db) => {
      const page = await listWorkflowRuns(db, { tenantId, workflowId });
      const record = await db.crmRecord.findUniqueOrThrow({ where: { id: recordId } });
      return { run: page.runs[0], record };
    });
    expect(beforeResume.run.status).toBe("WAITING");
    expect(beforeResume.run.stepCount).toBe(2);
    expect((beforeResume.record.properties as Record<string, unknown>).stage).toBe("before_delay");

    const detailBeforeResume = await withTenant(tenantId, (db) => getWorkflowRun(db, { tenantId, workflowId, runId: beforeResume.run.id }));
    expect(detailBeforeResume.steps.map((s) => s.actionType)).toEqual(["update_property", "delay"]);
    expect(detailBeforeResume.steps[1]).toMatchObject({ status: "RAN", actionType: "delay" });

    // Backdate resumeAt into the past, as if 4 hours had already elapsed,
    // then run the poller exactly as apps/api/src/index.ts's interval does.
    await withTenant(tenantId, (db) =>
      db.workflowRun.update({ where: { id: beforeResume.run.id }, data: { resumeAt: new Date(Date.now() - 1000) } }),
    );
    await processAllDueWorkflowDelays();

    const afterResume = await withTenant(tenantId, async (db) => {
      const page = await listWorkflowRuns(db, { tenantId, workflowId });
      const record = await db.crmRecord.findUniqueOrThrow({ where: { id: recordId } });
      return { run: page.runs[0], record };
    });
    expect(afterResume.run.status).toBe("SUCCESS");
    expect(afterResume.run.stepCount).toBe(3);
    expect((afterResume.record.properties as Record<string, unknown>).stage).toBe("after_delay");

    const detailAfterResume = await withTenant(tenantId, (db) => getWorkflowRun(db, { tenantId, workflowId, runId: afterResume.run.id }));
    expect(detailAfterResume.steps.map((s) => ({ actionType: s.actionType, status: s.status }))).toEqual([
      { actionType: "update_property", status: "RAN" },
      { actionType: "delay", status: "RAN" },
      { actionType: "update_property", status: "RAN" },
    ]);
  }, 20000);

  it("does not resume a run before its resumeAt has passed", async () => {
    // See the longer-timeout comment on the test above - same reason.
    tenantId = await createTestTenant();
    const { workflowId } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const workflow = await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        triggerEvent: "record_created",
        actions: [
          { actionType: "delay", config: { durationHours: 999 } },
          { actionType: "update_property", config: { propertyName: "stage", value: "after_delay" } },
        ],
      });
      await createRecord(db, { tenantId, objectTypeId: contactType.id, properties: {}, actorType: "USER", actorId: "u1" });
      return { workflowId: workflow.id };
    });

    await processAllDueWorkflowDelays(); // resumeAt is ~999h in the future - must be a no-op

    const page = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(page.runs[0].status).toBe("WAITING");
    expect(page.runs[0].stepCount).toBe(1);
  }, 20000);

  it("records a FAILED step (and keeps running later actions) when a delay action's config is invalid, instead of pausing forever", async () => {
    tenantId = await createTestTenant();
    const { workflowId } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const workflow = await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        triggerEvent: "record_created",
        actions: [
          { actionType: "delay", config: {} }, // missing durationHours
          { actionType: "update_property", config: { propertyName: "stage", value: "ran_anyway" } },
        ],
      });
      await createRecord(db, { tenantId, objectTypeId: contactType.id, properties: {}, actorType: "USER", actorId: "u1" });
      return { workflowId: workflow.id };
    });

    const page = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(page.runs[0].status).toBe("PARTIAL_FAILURE");
    const detail = await withTenant(tenantId, (db) => getWorkflowRun(db, { tenantId, workflowId, runId: page.runs[0].id }));
    expect(detail.steps[0]).toMatchObject({ actionType: "delay", status: "FAILED" });
    expect(detail.steps[0].errorMessage).toContain('positive "durationHours"');
    expect(detail.steps[1]).toMatchObject({ actionType: "update_property", status: "RAN" });
  });
});
