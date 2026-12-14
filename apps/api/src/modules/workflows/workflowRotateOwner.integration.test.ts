import { afterEach, describe, expect, it } from "vitest";
import { withTenant, type TenantDb } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { listWorkflowRuns } from "./workflowRunsService.js";
import { addWorkflowAction, WorkflowActionValidationError } from "./workflowsService.js";

const dbAvailable = await isDbAvailable();

/** Same minimal direct-db workflow setup as workflowEnrollInSequence.integration.test.ts. */
async function createActiveWorkflow(
  db: TenantDb,
  params: { tenantId: string; triggerObjectType: string; actions: { actionType: string; config: unknown }[] },
) {
  const workflow = await db.workflowDefinition.create({
    data: {
      tenantId: params.tenantId,
      name: "Test workflow",
      triggerObjectType: params.triggerObjectType,
      triggerEvent: "record_created",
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

async function makeReps(db: TenantDb, tenantId: string) {
  const repA = await db.user.create({ data: { tenantId, email: "a@example.com", name: "Rep A", role: "member", passwordHash: "x" } });
  const repB = await db.user.create({ data: { tenantId, email: "b@example.com", name: "Rep B", role: "member", passwordHash: "x" } });
  return { repA, repB };
}

describe.skipIf(!dbAvailable)("workflow action: rotate_owner", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("round robins owner assignment across a fixed userIds list, one further each run", async () => {
    tenantId = await createTestTenant();
    const { workflowId, repA, repB } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const { repA, repB } = await makeReps(db, tenantId);
      const workflow = await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        actions: [{ actionType: "rotate_owner", config: { userIds: [repA.id, repB.id], strategy: "round_robin", fallbackUserId: repA.id } }],
      });
      return { workflowId: workflow.id, repA, repB };
    });

    const firstRecord = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      return createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane", email: "jane@example.com" },
        actorType: "USER",
        actorId: "u1",
      });
    });
    const secondRecord = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      return createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "John", email: "john@example.com" },
        actorType: "USER",
        actorId: "u1",
      });
    });

    await withTenant(tenantId, async (db) => {
      const first = await db.crmRecord.findUniqueOrThrow({ where: { id: firstRecord.id } });
      const second = await db.crmRecord.findUniqueOrThrow({ where: { id: secondRecord.id } });
      expect((first.properties as Record<string, unknown>).owner_id).toBe(repA.id);
      expect((second.properties as Record<string, unknown>).owner_id).toBe(repB.id);
    });

    const page = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(page.runs.every((r) => r.status === "SUCCESS")).toBe(true);
  });

  it("assigns owner from a team's membership", async () => {
    tenantId = await createTestTenant();
    const { recordId, repA } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const { repA } = await makeReps(db, tenantId);
      const team = await db.team.create({ data: { tenantId, name: "Sales" } });
      await db.teamMembership.create({ data: { tenantId, teamId: team.id, userId: repA.id } });
      await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        actions: [{ actionType: "rotate_owner", config: { teamId: team.id, strategy: "round_robin", fallbackUserId: repA.id } }],
      });
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane", email: "jane@example.com" },
        actorType: "USER",
        actorId: "u1",
      });
      return { recordId: record.id, repA };
    });

    await withTenant(tenantId, async (db) => {
      const record = await db.crmRecord.findUniqueOrThrow({ where: { id: recordId } });
      expect((record.properties as Record<string, unknown>).owner_id).toBe(repA.id);
    });
  });

  it("falls back to the configured fallback owner when the pool is empty", async () => {
    tenantId = await createTestTenant();
    const { recordId, repA } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const { repA } = await makeReps(db, tenantId);
      const emptyTeam = await db.team.create({ data: { tenantId, name: "Empty team" } });
      await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        actions: [{ actionType: "rotate_owner", config: { teamId: emptyTeam.id, fallbackUserId: repA.id } }],
      });
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane", email: "jane@example.com" },
        actorType: "USER",
        actorId: "u1",
      });
      return { recordId: record.id, repA };
    });

    await withTenant(tenantId, async (db) => {
      const record = await db.crmRecord.findUniqueOrThrow({ where: { id: recordId } });
      expect((record.properties as Record<string, unknown>).owner_id).toBe(repA.id);
    });
  });

  it("territory routing: assigns owner from the first rule whose condition matches the record", async () => {
    tenantId = await createTestTenant();
    const { firstRecordId, secondRecordId, repA, repB } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const { repA, repB } = await makeReps(db, tenantId);
      await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        actions: [
          {
            actionType: "rotate_owner",
            config: {
              fallbackUserId: repA.id,
              rules: [
                { id: "west", label: "West", condition: { property: "region", operator: "equals", value: "west" }, userIds: [repB.id] },
                { id: "else", label: "Everywhere else", condition: null, userIds: [repA.id] },
              ],
            },
          },
        ],
      });
      const first = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane", email: "jane@example.com", region: "west" },
        actorType: "USER",
        actorId: "u1",
      });
      const second = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "John", email: "john@example.com", region: "east" },
        actorType: "USER",
        actorId: "u1",
      });
      return { firstRecordId: first.id, secondRecordId: second.id, repA, repB };
    });

    await withTenant(tenantId, async (db) => {
      const first = await db.crmRecord.findUniqueOrThrow({ where: { id: firstRecordId } });
      const second = await db.crmRecord.findUniqueOrThrow({ where: { id: secondRecordId } });
      expect((first.properties as Record<string, unknown>).owner_id).toBe(repB.id);
      expect((second.properties as Record<string, unknown>).owner_id).toBe(repA.id);
    });
  });

  it("territory routing: falls back to fallbackUserId when no rule matches", async () => {
    tenantId = await createTestTenant();
    const { recordId, repA } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const { repA, repB } = await makeReps(db, tenantId);
      await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        actions: [
          {
            actionType: "rotate_owner",
            config: {
              fallbackUserId: repA.id,
              rules: [{ id: "west", label: "West", condition: { property: "region", operator: "equals", value: "west" }, userIds: [repB.id] }],
            },
          },
        ],
      });
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane", email: "jane@example.com", region: "east" },
        actorType: "USER",
        actorId: "u1",
      });
      return { recordId: record.id, repA };
    });

    await withTenant(tenantId, async (db) => {
      const record = await db.crmRecord.findUniqueOrThrow({ where: { id: recordId } });
      expect((record.properties as Record<string, unknown>).owner_id).toBe(repA.id);
    });
  });

  it("territory routing: falls back to fallbackUserId when the matched rule's pool is empty", async () => {
    tenantId = await createTestTenant();
    const { recordId, repA } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const { repA } = await makeReps(db, tenantId);
      const emptyTeam = await db.team.create({ data: { tenantId, name: "Empty team" } });
      await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        actions: [
          {
            actionType: "rotate_owner",
            config: {
              fallbackUserId: repA.id,
              rules: [{ id: "west", label: "West", condition: { property: "region", operator: "equals", value: "west" }, teamId: emptyTeam.id }],
            },
          },
        ],
      });
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane", email: "jane@example.com", region: "west" },
        actorType: "USER",
        actorId: "u1",
      });
      return { recordId: record.id, repA };
    });

    await withTenant(tenantId, async (db) => {
      const record = await db.crmRecord.findUniqueOrThrow({ where: { id: recordId } });
      expect((record.properties as Record<string, unknown>).owner_id).toBe(repA.id);
    });
  });

  it("territory routing: round-robins independently per rule", async () => {
    tenantId = await createTestTenant();
    const { records, repA, repB } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const { repA, repB } = await makeReps(db, tenantId);
      const repC = await db.user.create({ data: { tenantId, email: "c@example.com", name: "Rep C", role: "member", passwordHash: "x" } });
      await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        actions: [
          {
            actionType: "rotate_owner",
            config: {
              strategy: "round_robin",
              fallbackUserId: repA.id,
              rules: [
                { id: "west", label: "West", condition: { property: "region", operator: "equals", value: "west" }, userIds: [repA.id, repB.id] },
                { id: "else", label: "Everywhere else", condition: null, userIds: [repC.id] },
              ],
            },
          },
        ],
      });
      const west1 = await createRecord(db, { tenantId, objectTypeId: contactType.id, properties: { email: "w1@example.com", region: "west" }, actorType: "USER", actorId: "u1" });
      const west2 = await createRecord(db, { tenantId, objectTypeId: contactType.id, properties: { email: "w2@example.com", region: "west" }, actorType: "USER", actorId: "u1" });
      const west3 = await createRecord(db, { tenantId, objectTypeId: contactType.id, properties: { email: "w3@example.com", region: "west" }, actorType: "USER", actorId: "u1" });
      return { records: { west1, west2, west3 }, repA, repB };
    });

    await withTenant(tenantId, async (db) => {
      const w1 = await db.crmRecord.findUniqueOrThrow({ where: { id: records.west1.id } });
      const w2 = await db.crmRecord.findUniqueOrThrow({ where: { id: records.west2.id } });
      const w3 = await db.crmRecord.findUniqueOrThrow({ where: { id: records.west3.id } });
      // Each is a separate workflow run (one per record_created trigger), so
      // the "west" rule's own persisted index advances across runs same as
      // the single-pool round_robin test above does.
      expect((w1.properties as Record<string, unknown>).owner_id).toBe(repA.id);
      expect((w2.properties as Record<string, unknown>).owner_id).toBe(repB.id);
      expect((w3.properties as Record<string, unknown>).owner_id).toBe(repA.id);
    });
  });

  it("addWorkflowAction rejects an empty rules list and duplicate rule ids", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      const workflow = await db.workflowDefinition.create({
        data: { tenantId, name: "Test", triggerObjectType: "contact", triggerEvent: "record_created", isActive: false },
      });

      await expect(
        addWorkflowAction(db, {
          tenantId,
          workflowId: workflow.id,
          actionType: "rotate_owner",
          config: { fallbackUserId: "x", rules: [] },
          scopeConfig: { target: "self" },
          actorType: "USER",
          actorId: "test",
        }),
      ).rejects.toThrow(WorkflowActionValidationError);

      await expect(
        addWorkflowAction(db, {
          tenantId,
          workflowId: workflow.id,
          actionType: "rotate_owner",
          config: {
            fallbackUserId: "x",
            rules: [
              { id: "dup", label: "A", condition: null, userIds: ["x"] },
              { id: "dup", label: "B", condition: null, userIds: ["y"] },
            ],
          },
          scopeConfig: { target: "self" },
          actorType: "USER",
          actorId: "test",
        }),
      ).rejects.toThrow(WorkflowActionValidationError);
    });
  });

  it("fails the step with a clear error when the pool is empty and there's no fallback", async () => {
    tenantId = await createTestTenant();
    const workflowId = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const emptyTeam = await db.team.create({ data: { tenantId, name: "Empty team" } });
      const workflow = await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        actions: [{ actionType: "rotate_owner", config: { teamId: emptyTeam.id } }],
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
});
