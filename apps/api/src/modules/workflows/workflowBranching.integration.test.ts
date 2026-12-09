import { afterEach, describe, expect, it } from "vitest";
import { withTenant, type TenantDb } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { getWorkflowRun, listWorkflowRuns } from "./workflowRunsService.js";
import { processAllDueWorkflowDelays } from "./workflowDelayProcessor.js";
import { addWorkflowAction } from "./workflowsService.js";

const dbAvailable = await isDbAvailable();

/** Same minimal direct-db workflow setup as the other workflow integration
 * test files - bypasses workflowsService.createWorkflow (starts inactive by
 * design) since these tests need an active workflow to trigger via a real
 * createRecord/updateRecord call. Supports `branchArmId` (the other files'
 * copies of this helper predate branching and don't). */
async function createActiveWorkflow(
  db: TenantDb,
  params: {
    tenantId: string;
    triggerObjectType: string;
    triggerEvent: "record_created" | "property_changed";
    actions: { actionType: string; config: unknown; branchArmId?: string }[];
  },
) {
  const workflow = await db.workflowDefinition.create({
    data: {
      tenantId: params.tenantId,
      name: "Test branching workflow",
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
        branchArmId: action.branchArmId ?? null,
      },
    });
  }
  return workflow;
}

describe.skipIf(!dbAvailable)("workflow branching", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("runs only the matching arm's actions, skipping the other arms entirely", async () => {
    tenantId = await createTestTenant();
    const recordId = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        triggerEvent: "record_created",
        actions: [
          {
            actionType: "branch",
            config: {
              arms: [
                { id: "hot", label: "Hot lead", condition: { property: "score", operator: "greater_than", value: "50" } },
                { id: "cold", label: "Cold lead", condition: null },
              ],
            },
          },
          { actionType: "update_property", config: { propertyName: "track", value: "hot" }, branchArmId: "hot" },
          { actionType: "update_property", config: { propertyName: "track", value: "cold" }, branchArmId: "cold" },
          { actionType: "update_property", config: { propertyName: "stage", value: "triaged" } }, // join point - no branchArmId
        ],
      });
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane", score: 80 },
        actorType: "USER",
        actorId: "u1",
      });
      return record.id;
    });

    const record = await withTenant(tenantId, (db) => db.crmRecord.findUniqueOrThrow({ where: { id: recordId } }));
    const properties = record.properties as Record<string, unknown>;
    expect(properties.track).toBe("hot");
    expect(properties.stage).toBe("triaged");

    const workflowId = await withTenant(tenantId, async (db) => (await db.workflowDefinition.findFirstOrThrow({ where: { tenantId } })).id);
    const page = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(page.runs[0].status).toBe("SUCCESS");
    const detail = await withTenant(tenantId, (db) => getWorkflowRun(db, { tenantId, workflowId, runId: page.runs[0].id }));
    // 4 actions total, but the "cold" arm's action is skipped entirely - not
    // even recorded as a SKIPPED step, same as any other branchArmId miss.
    expect(detail.steps.map((s) => s.actionType)).toEqual(["branch", "update_property", "update_property"]);
    expect(detail.steps[0].summary).toContain('matched "Hot lead"');
  });

  it("falls through to the join point with nothing from any arm when no arm matches and there's no default", async () => {
    tenantId = await createTestTenant();
    const recordId = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        triggerEvent: "record_created",
        actions: [
          {
            actionType: "branch",
            config: {
              arms: [{ id: "hot", label: "Hot lead", condition: { property: "score", operator: "greater_than", value: "50" } }],
            },
          },
          { actionType: "update_property", config: { propertyName: "track", value: "hot" }, branchArmId: "hot" },
          { actionType: "update_property", config: { propertyName: "stage", value: "triaged" } },
        ],
      });
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane", score: 10 },
        actorType: "USER",
        actorId: "u1",
      });
      return record.id;
    });

    const record = await withTenant(tenantId, (db) => db.crmRecord.findUniqueOrThrow({ where: { id: recordId } }));
    const properties = record.properties as Record<string, unknown>;
    expect(properties.track).toBeUndefined();
    expect(properties.stage).toBe("triaged");

    const workflowId = await withTenant(tenantId, async (db) => (await db.workflowDefinition.findFirstOrThrow({ where: { tenantId } })).id);
    const page = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    const detail = await withTenant(tenantId, (db) => getWorkflowRun(db, { tenantId, workflowId, runId: page.runs[0].id }));
    expect(detail.steps.map((s) => s.actionType)).toEqual(["branch", "update_property"]);
    expect(detail.steps[0].summary).toBe("Branch: no path matched");
  });

  it("re-enters the correct arm when the run pauses on a delay after the branch and the poller resumes it", async () => {
    tenantId = await createTestTenant();
    const { workflowId, recordId } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const workflow = await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        triggerEvent: "record_created",
        actions: [
          {
            actionType: "branch",
            config: { arms: [{ id: "vip", label: "VIP", condition: { property: "tier", operator: "equals", value: "vip" } }] },
          },
          { actionType: "delay", config: { durationHours: 4 }, branchArmId: "vip" },
          { actionType: "update_property", config: { propertyName: "track", value: "vip-followup" }, branchArmId: "vip" },
        ],
      });
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { tier: "vip" },
        actorType: "USER",
        actorId: "u1",
      });
      return { workflowId: workflow.id, recordId: record.id };
    });

    const beforeResume = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(beforeResume.runs[0].status).toBe("WAITING");

    await withTenant(tenantId, (db) =>
      db.workflowRun.update({ where: { id: beforeResume.runs[0].id }, data: { resumeAt: new Date(Date.now() - 1000) } }),
    );
    await processAllDueWorkflowDelays();

    const record = await withTenant(tenantId, (db) => db.crmRecord.findUniqueOrThrow({ where: { id: recordId } }));
    expect((record.properties as Record<string, unknown>).track).toBe("vip-followup");

    const afterResume = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(afterResume.runs[0].status).toBe("SUCCESS");
    const detail = await withTenant(tenantId, (db) => getWorkflowRun(db, { tenantId, workflowId, runId: afterResume.runs[0].id }));
    expect(detail.steps.map((s) => s.actionType)).toEqual(["branch", "delay", "update_property"]);
  }, 20000);

  it("addWorkflowAction rejects a branch config with no arms, and an action whose branchArmId matches no known arm", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      const workflow = await db.workflowDefinition.create({
        data: { tenantId, name: "Test", triggerObjectType: "contact", triggerEvent: "record_created", isActive: false },
      });

      await expect(
        addWorkflowAction(db, {
          tenantId,
          workflowId: workflow.id,
          actionType: "branch",
          config: { arms: [] },
          scopeConfig: { target: "self" },
          actorType: "USER",
          actorId: "test",
        }),
      ).rejects.toThrow("at least one path");

      await expect(
        addWorkflowAction(db, {
          tenantId,
          workflowId: workflow.id,
          actionType: "update_property",
          config: { propertyName: "x", value: "y" },
          scopeConfig: { target: "self" },
          branchArmId: "no-such-arm",
          actorType: "USER",
          actorId: "test",
        }),
      ).rejects.toThrow("doesn't match any path");
    });
  });
});
