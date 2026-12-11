import { afterEach, describe, expect, it } from "vitest";
import { withTenant, type TenantDb } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { getEventWithRegistrations } from "../marketingEvents/marketingEventsService.js";
import { listWorkflowRuns } from "./workflowRunsService.js";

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

describe.skipIf(!dbAvailable)("workflow action: register_for_marketing_event", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("registers the triggering contact for the configured event", async () => {
    tenantId = await createTestTenant();
    const { workflowId, eventId, contactId } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const eventType = await getObjectTypeByName(db, tenantId, "marketing_event");
      const event = await createRecord(db, { tenantId, objectTypeId: eventType.id, properties: { name: "Launch webinar", event_type: "webinar" }, actorType: "USER", actorId: "u1" });
      const workflow = await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        actions: [{ actionType: "register_for_marketing_event", config: { eventId: event.id, eventName: event.primaryLabel } }],
      });
      const contact = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane", email: "jane@example.com" },
        actorType: "USER",
        actorId: "u1",
      });
      return { workflowId: workflow.id, eventId: event.id, contactId: contact.id };
    });

    const page = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(page.runs[0]).toMatchObject({ status: "SUCCESS" });

    const { registrations } = await withTenant(tenantId, (db) => getEventWithRegistrations(db, tenantId, eventId));
    expect(registrations).toHaveLength(1);
    const regProps = registrations[0].properties as Record<string, unknown>;
    expect(regProps.contact_id).toBe(contactId);
    expect(regProps.status).toBe("registered");
  });

  it("fails the step with a clear error when eventId is missing", async () => {
    tenantId = await createTestTenant();
    const workflowId = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const workflow = await createActiveWorkflow(db, {
        tenantId,
        triggerObjectType: "contact",
        actions: [{ actionType: "register_for_marketing_event", config: {} }],
      });
      await createRecord(db, { tenantId, objectTypeId: contactType.id, properties: { first_name: "Jane" }, actorType: "USER", actorId: "u1" });
      return workflow.id;
    });

    const page = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(page.runs[0].status).toBe("FAILED");
  });
});
