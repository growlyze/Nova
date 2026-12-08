import { afterEach, describe, expect, it } from "vitest";
import { withTenant, type TenantDb } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord, updateRecord } from "../records/recordsService.js";
import { listWorkflowRuns } from "./workflowRunsService.js";
import { processAllDueWorkflowDelays } from "./workflowDelayProcessor.js";
import type { FilterConfig } from "../../lib/conditionMatching.js";

const dbAvailable = await isDbAvailable();

/** Same minimal direct-db workflow setup as workflowDelayProcessor's own
 * copy - bypasses workflowsService.createWorkflow (starts inactive by
 * design) since these tests need an active workflow triggered via a real
 * createRecord/updateRecord. Extended with goalCondition/allowReenrollment,
 * both added 2026-12-09. */
async function createActiveWorkflow(
  db: TenantDb,
  params: {
    tenantId: string;
    triggerObjectType: string;
    triggerEvent: "record_created" | "property_changed";
    triggerConfig?: Record<string, unknown>;
    actions: { actionType: string; config: unknown }[];
    goalCondition?: FilterConfig;
    allowReenrollment?: boolean;
  },
) {
  const workflow = await db.workflowDefinition.create({
    data: {
      tenantId: params.tenantId,
      name: "Test goal/reenrollment workflow",
      triggerObjectType: params.triggerObjectType,
      triggerEvent: params.triggerEvent,
      triggerConfig: (params.triggerConfig as object) ?? {},
      isActive: true,
      goalCondition: (params.goalCondition as object) ?? undefined,
      allowReenrollment: params.allowReenrollment ?? true,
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

describe.skipIf(!dbAvailable)("workflow goal criteria + re-enrollment", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("allowReenrollment: false - a record is only ever enrolled once, even if the trigger matches again", async () => {
    tenantId = await createTestTenant();
    const { workflowId, recordId } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const workflow = await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        triggerEvent: "property_changed",
        // Scoped to "first_name" specifically - the action below writes to
        // a DIFFERENT property ("touched"), so the action's own update
        // never re-matches this same trigger. With no propertyName filter
        // at all, "any property change matches" would mean the action's
        // own write re-triggers itself recursively (bounded by
        // MAX_TRIGGER_DEPTH = 5 in workflowEngine.ts), which is a real but
        // unrelated self-cascade scenario, not what this test is about.
        triggerConfig: { propertyName: "first_name" },
        actions: [{ actionType: "update_property", config: { propertyName: "touched", value: "yes" } }],
        allowReenrollment: false,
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

    await withTenant(tenantId, (db) =>
      updateRecord(db, { tenantId, recordId, properties: { first_name: "Jane2" }, actorType: "USER", actorId: "u1" }),
    );
    await withTenant(tenantId, (db) =>
      updateRecord(db, { tenantId, recordId, properties: { first_name: "Jane3" }, actorType: "USER", actorId: "u1" }),
    );

    const page = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(page.runs).toHaveLength(1);
  });

  it("allowReenrollment: true (the default) - the record enrolls again every time the trigger matches", async () => {
    tenantId = await createTestTenant();
    const { workflowId, recordId } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const workflow = await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        triggerEvent: "property_changed",
        // Same reasoning as the test above - avoids a self-triggering
        // cascade from the action's own write.
        triggerConfig: { propertyName: "first_name" },
        actions: [{ actionType: "update_property", config: { propertyName: "touched", value: "yes" } }],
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

    await withTenant(tenantId, (db) =>
      updateRecord(db, { tenantId, recordId, properties: { first_name: "Jane2" }, actorType: "USER", actorId: "u1" }),
    );
    await withTenant(tenantId, (db) =>
      updateRecord(db, { tenantId, recordId, properties: { first_name: "Jane3" }, actorType: "USER", actorId: "u1" }),
    );

    const page = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(page.runs).toHaveLength(2);
  });

  it("a goal already met at enrollment time skips every action - the run is GOAL_MET with zero steps", async () => {
    tenantId = await createTestTenant();
    const { workflowId, recordId } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const workflow = await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        triggerEvent: "record_created",
        actions: [{ actionType: "update_property", config: { propertyName: "nurtured", value: "yes" } }],
        goalCondition: { match: "all", conditions: [{ property: "lifecycle_stage", operator: "equals", value: "customer" }] },
      });
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane", lifecycle_stage: "customer" },
        actorType: "USER",
        actorId: "u1",
      });
      return { workflowId: workflow.id, recordId: record.id };
    });

    const { run, record } = await withTenant(tenantId, async (db) => {
      const page = await listWorkflowRuns(db, { tenantId, workflowId });
      const record = await db.crmRecord.findUniqueOrThrow({ where: { id: recordId } });
      return { run: page.runs[0], record };
    });
    expect(run.status).toBe("GOAL_MET");
    expect(run.stepCount).toBe(0);
    // The action never ran - the goal check short-circuited before it.
    expect((record.properties as Record<string, unknown>).nurtured).toBeUndefined();
  });

  it("a goal that becomes true while a run is WAITING on a delay exits the workflow instead of running the remaining actions", async () => {
    tenantId = await createTestTenant();
    const { workflowId, recordId } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const workflow = await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        triggerEvent: "record_created",
        actions: [
          { actionType: "delay", config: { durationHours: 4 } },
          { actionType: "update_property", config: { propertyName: "nurtured", value: "yes" } },
        ],
        goalCondition: { match: "all", conditions: [{ property: "lifecycle_stage", operator: "equals", value: "customer" }] },
      });
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane", lifecycle_stage: "lead" },
        actorType: "USER",
        actorId: "u1",
      });
      return { workflowId: workflow.id, recordId: record.id };
    });

    const beforeResume = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(beforeResume.runs[0].status).toBe("WAITING");

    // The record converted while the workflow was waiting out its delay -
    // independent of this workflow (e.g. a sales rep closed the deal).
    await withTenant(tenantId, (db) =>
      updateRecord(db, { tenantId, recordId, properties: { lifecycle_stage: "customer" }, actorType: "USER", actorId: "u1" }),
    );
    await withTenant(tenantId, (db) =>
      db.workflowRun.update({ where: { id: beforeResume.runs[0].id }, data: { resumeAt: new Date(Date.now() - 1000) } }),
    );
    await processAllDueWorkflowDelays();

    const { run, record } = await withTenant(tenantId, async (db) => {
      const page = await listWorkflowRuns(db, { tenantId, workflowId });
      const record = await db.crmRecord.findUniqueOrThrow({ where: { id: recordId } });
      return { run: page.runs[0], record };
    });
    expect(run.status).toBe("GOAL_MET");
    // The post-delay action never ran - the goal check exited before it.
    expect((record.properties as Record<string, unknown>).nurtured).toBeUndefined();
  }, 20000);
});
