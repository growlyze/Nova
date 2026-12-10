import { afterEach, describe, expect, it } from "vitest";
import { withTenant, type TenantDb } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord, updateRecord } from "../records/recordsService.js";
import { listWorkflowRuns } from "./workflowRunsService.js";

const dbAvailable = await isDbAvailable();

/** Same minimal direct-db workflow setup as workflowRuns.integration.test.ts. */
async function createActiveWorkflow(
  db: TenantDb,
  params: {
    tenantId: string;
    triggerObjectType: string;
    triggerEvent?: "record_created" | "property_changed";
    actions: { actionType: string; config: unknown }[];
  },
) {
  const workflow = await db.workflowDefinition.create({
    data: {
      tenantId: params.tenantId,
      name: "Test workflow",
      triggerObjectType: params.triggerObjectType,
      triggerEvent: params.triggerEvent ?? "record_created",
      isActive: true,
    },
  });
  for (const [order, action] of params.actions.entries()) {
    await db.workflowAction.create({
      data: { workflowId: workflow.id, order, actionType: action.actionType, config: action.config as object, scopeConfig: { target: "self" } },
    });
  }
  return workflow;
}

async function createSequence(db: TenantDb, tenantId: string, isActive: boolean) {
  return db.emailSequence.create({
    data: {
      tenantId,
      name: "Welcome series",
      objectType: "contact",
      isActive,
      steps: { create: [{ order: 0, subject: "Hi {{first_name}}", body: "Welcome!", delayHours: 0 }] },
    },
  });
}

describe.skipIf(!dbAvailable)("workflow action: enroll_in_sequence", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("enrolls the triggering record in the chosen sequence, with a human-readable step summary", async () => {
    tenantId = await createTestTenant();
    const { workflowId, recordId, sequenceId } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const sequence = await createSequence(db, tenantId, true);
      const workflow = await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        actions: [{ actionType: "enroll_in_sequence", config: { sequenceId: sequence.id, sequenceName: sequence.name } }],
      });
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane", email: "jane@example.com" },
        actorType: "USER",
        actorId: "u1",
      });
      return { workflowId: workflow.id, recordId: record.id, sequenceId: sequence.id };
    });

    const page = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(page.runs[0]).toMatchObject({ status: "SUCCESS" });

    await withTenant(tenantId, async (db) => {
      const enrollment = await db.emailSequenceEnrollment.findUnique({
        where: { sequenceId_recordId: { sequenceId, recordId } },
      });
      expect(enrollment).not.toBeNull();
      expect(enrollment?.currentStepIndex).toBe(0);
    });

    const steps = await withTenant(tenantId, async (db) => {
      const run = await db.workflowRun.findFirstOrThrow({ where: { tenantId, workflowId } });
      return db.workflowRunStep.findMany({ where: { runId: run.id } });
    });
    expect(steps[0]).toMatchObject({ status: "RAN", summary: 'Enrolled in sequence "Welcome series"' });
  });

  it("fails the step with a clear error when the sequence isn't active", async () => {
    tenantId = await createTestTenant();
    const workflowId = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const sequence = await createSequence(db, tenantId, false);
      const workflow = await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        actions: [{ actionType: "enroll_in_sequence", config: { sequenceId: sequence.id, sequenceName: sequence.name } }],
      });
      await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane", email: "jane@example.com" },
        actorType: "USER",
        actorId: "u1",
      });
      return workflow.id;
    });

    const page = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(page.runs[0].status).toBe("FAILED");
  });

  it("treats re-enrolling an already-enrolled record as a no-op, not a failure", async () => {
    tenantId = await createTestTenant();
    const { workflowId, recordId } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const sequence = await createSequence(db, tenantId, true);
      // Triggered on property_changed (not record_created) so creating the
      // record below doesn't itself enroll it - the pre-existing enrollment
      // is seeded directly afterward, then a later property update is what
      // actually fires the action, hitting the already-enrolled record.
      const workflow = await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        triggerEvent: "property_changed",
        actions: [{ actionType: "enroll_in_sequence", config: { sequenceId: sequence.id, sequenceName: sequence.name } }],
      });
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane", email: "jane@example.com" },
        actorType: "USER",
        actorId: "u1",
      });
      await db.emailSequenceEnrollment.create({
        data: { tenantId, sequenceId: sequence.id, recordId: record.id, currentStepIndex: 0 },
      });
      return { workflowId: workflow.id, recordId: record.id };
    });

    await withTenant(tenantId, (db) =>
      updateRecord(db, { tenantId, recordId, properties: { first_name: "Janet" }, actorType: "USER", actorId: "u1" }),
    );

    const page = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(page.runs[0]).toMatchObject({ status: "SUCCESS" });
  });
});
