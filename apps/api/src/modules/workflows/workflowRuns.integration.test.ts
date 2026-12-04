import { afterEach, describe, expect, it } from "vitest";
import { withTenant, type TenantDb } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { getWorkflowRun, listWorkflowRuns } from "./workflowRunsService.js";

const dbAvailable = await isDbAvailable();

/** Minimal direct-db workflow setup - bypasses workflowsService.createWorkflow
 * (which starts a workflow inactive by design) since these tests need an
 * active, already-fully-configured workflow to trigger via a real
 * createRecord/updateRecord call, exactly how workflowEngine.ts is actually
 * invoked in production (see recordsService.ts). */
async function createActiveWorkflow(
  db: TenantDb,
  params: {
    tenantId: string;
    triggerObjectType: string;
    triggerEvent: "record_created" | "property_changed";
    actions: { actionType: string; config: unknown; condition?: unknown }[];
  },
) {
  const workflow = await db.workflowDefinition.create({
    data: {
      tenantId: params.tenantId,
      name: "Test workflow",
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
        condition: action.condition ? (action.condition as object) : undefined,
      },
    });
  }
  return workflow;
}

describe.skipIf(!dbAvailable)("workflow execution transparency", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("records a SUCCESS run with a RAN step when every action runs", async () => {
    tenantId = await createTestTenant();
    const recordId = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        triggerEvent: "record_created",
        actions: [{ actionType: "update_property", config: { propertyName: "last_name", value: "Updated" } }],
      });
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane" },
        // primaryLabel is caller-supplied, not auto-derived from properties
        // (see recordsRoutes.ts - the frontend computes it before posting) -
        // passed explicitly here to exercise the "has a label" path; the
        // "deleted record" test below exercises the null-fallback path.
        primaryLabel: "Jane",
        actorType: "USER",
        actorId: "u1",
      });
      return record.id;
    });

    const workflowId = await withTenant(tenantId, async (db) => {
      const wf = await db.workflowDefinition.findFirstOrThrow({ where: { tenantId } });
      return wf.id;
    });

    const page = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(page.total).toBe(1);
    expect(page.runs[0]).toMatchObject({ status: "SUCCESS", stepCount: 1, recordId });
    expect(page.runs[0].recordLabel).not.toBeNull();

    const detail = await withTenant(tenantId, (db) => getWorkflowRun(db, { tenantId, workflowId, runId: page.runs[0].id }));
    expect(detail.steps).toHaveLength(1);
    expect(detail.steps[0]).toMatchObject({ status: "RAN", actionType: "update_property", summary: 'Set "last_name" to "Updated"' });
  });

  it("records a SKIPPED run when an action's condition doesn't match", async () => {
    tenantId = await createTestTenant();
    const workflowId = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const workflow = await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        triggerEvent: "record_created",
        actions: [
          {
            actionType: "update_property",
            config: { propertyName: "last_name", value: "Updated" },
            condition: { property: "first_name", operator: "equals", value: "Nobody" },
          },
        ],
      });
      await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane" },
        actorType: "USER",
        actorId: "u1",
      });
      return workflow.id;
    });

    const page = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(page.runs[0].status).toBe("SKIPPED");
    const detail = await withTenant(tenantId, (db) => getWorkflowRun(db, { tenantId, workflowId, runId: page.runs[0].id }));
    expect(detail.steps[0]).toMatchObject({ status: "SKIPPED" });
    expect(detail.steps[0].summary).toContain("condition not met");
  });

  it("records a FAILED run with the thrown error message when an action throws", async () => {
    tenantId = await createTestTenant();
    const workflowId = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const workflow = await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        triggerEvent: "record_created",
        actions: [{ actionType: "update_property", config: {} }], // missing required propertyName -> throws
      });
      await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane" },
        actorType: "USER",
        actorId: "u1",
      });
      return workflow.id;
    });

    const page = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(page.runs[0].status).toBe("FAILED");
    const detail = await withTenant(tenantId, (db) => getWorkflowRun(db, { tenantId, workflowId, runId: page.runs[0].id }));
    expect(detail.steps[0].status).toBe("FAILED");
    expect(detail.steps[0].errorMessage).toContain('missing "propertyName"');
  });

  it("records a PARTIAL_FAILURE run when some actions run and others fail", async () => {
    tenantId = await createTestTenant();
    const workflowId = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const workflow = await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        triggerEvent: "record_created",
        actions: [
          { actionType: "update_property", config: { propertyName: "last_name", value: "Updated" } },
          { actionType: "update_property", config: {} },
        ],
      });
      await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane" },
        actorType: "USER",
        actorId: "u1",
      });
      return workflow.id;
    });

    const page = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(page.runs[0]).toMatchObject({ status: "PARTIAL_FAILURE", stepCount: 2 });
  });

  it("returns a placeholder recordLabel (never null) for a record that still exists but has no primaryLabel set", async () => {
    tenantId = await createTestTenant();
    const workflowId = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const workflow = await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        triggerEvent: "record_created",
        actions: [{ actionType: "update_property", config: { propertyName: "last_name", value: "Updated" } }],
      });
      // No primaryLabel passed - this must NOT be confused with a deleted
      // record (null) just because the label happens to be unset.
      await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane" },
        actorType: "USER",
        actorId: "u1",
      });
      return workflow.id;
    });

    const page = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(page.runs[0].recordLabel).not.toBeNull();

    const detail = await withTenant(tenantId, (db) => getWorkflowRun(db, { tenantId, workflowId, runId: page.runs[0].id }));
    expect(detail.recordLabel).not.toBeNull();
  });

  it("falls back to a null recordLabel once the triggering record has been deleted", async () => {
    tenantId = await createTestTenant();
    const { workflowId, runId } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const workflow = await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        triggerEvent: "record_created",
        actions: [{ actionType: "update_property", config: { propertyName: "last_name", value: "Updated" } }],
      });
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane" },
        actorType: "USER",
        actorId: "u1",
      });
      const run = await db.workflowRun.findFirstOrThrow({ where: { tenantId, workflowId: workflow.id } });
      await db.crmRecord.delete({ where: { id: record.id } });
      return { workflowId: workflow.id, runId: run.id };
    });

    const detail = await withTenant(tenantId, (db) => getWorkflowRun(db, { tenantId, workflowId, runId }));
    expect(detail.recordLabel).toBeNull();

    const page = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(page.runs[0].recordLabel).toBeNull();
  });

  it("only returns runs for the given workflow, not every workflow in the tenant", async () => {
    tenantId = await createTestTenant();
    const { workflowAId, workflowBId } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const workflowA = await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        triggerEvent: "record_created",
        actions: [{ actionType: "update_property", config: { propertyName: "last_name", value: "A" } }],
      });
      const workflowB = await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        triggerEvent: "record_created",
        actions: [{ actionType: "update_property", config: { propertyName: "last_name", value: "B" } }],
      });
      await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane" },
        actorType: "USER",
        actorId: "u1",
      });
      return { workflowAId: workflowA.id, workflowBId: workflowB.id };
    });

    const pageA = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId: workflowAId }));
    const pageB = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId: workflowBId }));
    expect(pageA.total).toBe(1);
    expect(pageB.total).toBe(1);
    expect(pageA.runs[0].id).not.toBe(pageB.runs[0].id);
  });

  it("paginates with limit/offset, newest first", async () => {
    tenantId = await createTestTenant();
    const workflowId = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const workflow = await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        triggerEvent: "record_created",
        actions: [{ actionType: "update_property", config: { propertyName: "last_name", value: "Updated" } }],
      });
      // Three separate triggering records, not repeated updates to one record
      // - record_created only fires once per record, so this can't
      // self-cascade the way a property_changed trigger whose own action
      // changes a property would (that action's write is itself a property
      // change, which would re-match and recurse up to MAX_TRIGGER_DEPTH).
      for (const name of ["Jane", "Jo", "Jun"]) {
        await createRecord(db, {
          tenantId,
          objectTypeId: contactType.id,
          properties: { first_name: name },
          actorType: "USER",
          actorId: "u1",
        });
      }
      return workflow.id;
    });

    const firstPage = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId, limit: 2, offset: 0 }));
    const secondPage = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId, limit: 2, offset: 2 }));
    expect(firstPage.total).toBe(3);
    expect(firstPage.runs).toHaveLength(2);
    expect(secondPage.runs).toHaveLength(1);
    expect(firstPage.runs[0].startedAt.getTime()).toBeGreaterThanOrEqual(firstPage.runs[1].startedAt.getTime());
  });
});
