import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import {
  addWorkflowAction,
  createWorkflow,
  getWorkflow,
  removeWorkflowAction,
  renameWorkflow,
  reorderWorkflowActions,
  updateWorkflowAction,
  WorkflowActionValidationError,
} from "./workflowsService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("workflows - visual builder backend", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("rejects an 'associated' scope with no label as a clean validation error, not a crash", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const workflow = await createWorkflow(db, {
        tenantId,
        name: "Test",
        triggerObjectType: "contact",
        triggerEvent: "record_created",
        actorType: "USER",
        actorId: "test",
      });

      await expect(
        addWorkflowAction(db, {
          tenantId,
          workflowId: workflow.id,
          actionType: "update_property",
          config: { propertyName: "first_name", value: "x" },
          scopeConfig: { target: "associated" }, // no label - the bug found live
          actorType: "USER",
          actorId: "test",
        }),
      ).rejects.toThrow(WorkflowActionValidationError);
    });
  });

  it("adds actions in order, edits one in place without changing its position, and removes one", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const workflow = await createWorkflow(db, {
        tenantId,
        name: "Onboarding",
        triggerObjectType: "contact",
        triggerEvent: "record_created",
        actorType: "USER",
        actorId: "test",
      });

      const a1 = await addWorkflowAction(db, {
        tenantId,
        workflowId: workflow.id,
        actionType: "update_property",
        config: { propertyName: "first_name", value: "A" },
        scopeConfig: { target: "self" },
        actorType: "USER",
        actorId: "test",
      });
      const a2 = await addWorkflowAction(db, {
        tenantId,
        workflowId: workflow.id,
        actionType: "update_property",
        config: { propertyName: "last_name", value: "B" },
        scopeConfig: { target: "self" },
        actorType: "USER",
        actorId: "test",
      });

      let fetched = await getWorkflow(db, tenantId, workflow.id);
      expect(fetched.actions.map((a) => a.id)).toEqual([a1.id, a2.id]);

      await updateWorkflowAction(db, {
        tenantId,
        workflowId: workflow.id,
        actionId: a1.id,
        actionType: "update_property",
        config: { propertyName: "first_name", value: "CHANGED" },
        scopeConfig: { target: "self" },
        actorType: "USER",
        actorId: "test",
      });

      fetched = await getWorkflow(db, tenantId, workflow.id);
      expect(fetched.actions.map((a) => a.id)).toEqual([a1.id, a2.id]); // order unchanged
      expect((fetched.actions[0].config as Record<string, unknown>).value).toBe("CHANGED");

      await removeWorkflowAction(db, { tenantId, workflowId: workflow.id, actionId: a1.id, actorType: "USER", actorId: "test" });
      fetched = await getWorkflow(db, tenantId, workflow.id);
      expect(fetched.actions.map((a) => a.id)).toEqual([a2.id]);
    });
  });

  it("reorders actions by the given id list, and rejects a list that doesn't match", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const workflow = await createWorkflow(db, {
        tenantId,
        name: "Reorder test",
        triggerObjectType: "contact",
        triggerEvent: "record_created",
        actorType: "USER",
        actorId: "test",
      });

      const a1 = await addWorkflowAction(db, { tenantId, workflowId: workflow.id, actionType: "update_property", config: {}, scopeConfig: { target: "self" }, actorType: "USER", actorId: "test" });
      const a2 = await addWorkflowAction(db, { tenantId, workflowId: workflow.id, actionType: "update_property", config: {}, scopeConfig: { target: "self" }, actorType: "USER", actorId: "test" });
      const a3 = await addWorkflowAction(db, { tenantId, workflowId: workflow.id, actionType: "update_property", config: {}, scopeConfig: { target: "self" }, actorType: "USER", actorId: "test" });

      await reorderWorkflowActions(db, { tenantId, workflowId: workflow.id, actionIds: [a3.id, a1.id, a2.id], actorType: "USER", actorId: "test" });
      const fetched = await getWorkflow(db, tenantId, workflow.id);
      expect(fetched.actions.map((a) => a.id)).toEqual([a3.id, a1.id, a2.id]);

      await expect(
        reorderWorkflowActions(db, { tenantId, workflowId: workflow.id, actionIds: [a1.id, a2.id], actorType: "USER", actorId: "test" }), // missing a3
      ).rejects.toThrow(WorkflowActionValidationError);
    });
  });

  it("renames a workflow", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const workflow = await createWorkflow(db, {
        tenantId,
        name: "Original name",
        triggerObjectType: "contact",
        triggerEvent: "record_created",
        actorType: "USER",
        actorId: "test",
      });

      const renamed = await renameWorkflow(db, { tenantId, workflowId: workflow.id, name: "New name", actorType: "USER", actorId: "test" });
      expect(renamed.name).toBe("New name");
    });
  });
});
