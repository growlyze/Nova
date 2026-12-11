import { afterEach, describe, expect, it } from "vitest";
import { withTenant, type TenantDb } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord, updateRecord } from "../records/recordsService.js";
import { createList, addToStaticList, removeFromStaticList } from "../lists/listsService.js";
import { listWorkflowRuns } from "./workflowRunsService.js";

const dbAvailable = await isDbAvailable();

/** Same minimal direct-db workflow setup as workflowRuns.integration.test.ts,
 * extended with an optional triggerConfig for this trigger type's
 * {listId, direction} shape. */
async function createListTriggeredWorkflow(
  db: TenantDb,
  params: { tenantId: string; triggerObjectType: string; triggerConfig: { listId: string; direction: "entered" | "exited" } },
) {
  const workflow = await db.workflowDefinition.create({
    data: {
      tenantId: params.tenantId,
      name: "Test workflow",
      triggerObjectType: params.triggerObjectType,
      triggerEvent: "list_membership_changed",
      triggerConfig: params.triggerConfig,
      isActive: true,
    },
  });
  await db.workflowAction.create({
    data: {
      workflowId: workflow.id,
      order: 0,
      actionType: "update_property",
      config: { propertyName: "lifecycle_stage", value: "customer" },
      scopeConfig: { target: "self" },
    },
  });
  return workflow;
}

describe.skipIf(!dbAvailable)("workflow trigger: list_membership_changed", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("fires when a record is added to a STATIC list, and again when removed", async () => {
    tenantId = await createTestTenant();
    const { enteredWorkflowId, exitedWorkflowId, recordId, listId } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const list = await createList(db, {
        tenantId,
        objectTypeName: "contact",
        name: "VIPs",
        type: "STATIC",
        actorId: "u1",
      });
      const enteredWorkflow = await createListTriggeredWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        triggerConfig: { listId: list.id, direction: "entered" },
      });
      const exitedWorkflow = await createListTriggeredWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        triggerConfig: { listId: list.id, direction: "exited" },
      });
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane", email: "jane@example.com" },
        actorType: "USER",
        actorId: "u1",
      });
      return { enteredWorkflowId: enteredWorkflow.id, exitedWorkflowId: exitedWorkflow.id, recordId: record.id, listId: list.id };
    });

    await withTenant(tenantId, (db) => addToStaticList(db, { tenantId, listId, recordId, actorId: "u1" }));

    let enteredRuns = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId: enteredWorkflowId }));
    expect(enteredRuns.runs).toHaveLength(1);
    expect(enteredRuns.runs[0]).toMatchObject({ status: "SUCCESS" });
    let exitedRuns = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId: exitedWorkflowId }));
    expect(exitedRuns.runs).toHaveLength(0);

    await withTenant(tenantId, (db) => removeFromStaticList(db, { tenantId, listId, recordId, actorId: "u1" }));

    enteredRuns = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId: enteredWorkflowId }));
    expect(enteredRuns.runs).toHaveLength(1); // unchanged - "entered" doesn't re-fire on removal
    exitedRuns = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId: exitedWorkflowId }));
    expect(exitedRuns.runs).toHaveLength(1);
    expect(exitedRuns.runs[0]).toMatchObject({ status: "SUCCESS" });
  });

  it("fires when a record crosses a DYNAMIC list's filter boundary via record_created/property_changed", async () => {
    tenantId = await createTestTenant();
    const { enteredWorkflowId, exitedWorkflowId, recordId } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const list = await createList(db, {
        tenantId,
        objectTypeName: "contact",
        name: "Open leads",
        type: "DYNAMIC",
        filterConfig: { match: "all", conditions: [{ property: "status", operator: "equals", value: "open" }] },
        actorId: "u1",
      });
      const enteredWorkflow = await createListTriggeredWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        triggerConfig: { listId: list.id, direction: "entered" },
      });
      const exitedWorkflow = await createListTriggeredWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        triggerConfig: { listId: list.id, direction: "exited" },
      });
      // Created already matching the filter -> "entered" fires immediately
      // off record_created (before = not-a-member, after = member).
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane", email: "jane@example.com", status: "open" },
        actorType: "USER",
        actorId: "u1",
      });
      return { enteredWorkflowId: enteredWorkflow.id, exitedWorkflowId: exitedWorkflow.id, recordId: record.id };
    });

    let enteredRuns = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId: enteredWorkflowId }));
    expect(enteredRuns.runs).toHaveLength(1);
    expect(enteredRuns.runs[0]).toMatchObject({ status: "SUCCESS" });

    // Crossing OUT of the filter via a property update -> "exited" fires.
    await withTenant(tenantId, (db) =>
      updateRecord(db, { tenantId, recordId, properties: { status: "closed" }, actorType: "USER", actorId: "u1" }),
    );

    const exitedRuns = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId: exitedWorkflowId }));
    expect(exitedRuns.runs).toHaveLength(1);
    expect(exitedRuns.runs[0]).toMatchObject({ status: "SUCCESS" });
  });
});
