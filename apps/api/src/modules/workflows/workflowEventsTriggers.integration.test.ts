import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { withTenant, type TenantDb } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { logEngagement } from "../engagements/engagementsService.js";
import { recordInboundCall } from "../calling/callingService.js";
import { recordInboundSms } from "../sms/smsService.js";
import { listWorkflowRuns } from "./workflowRunsService.js";
import { buildServer } from "../../server.js";

const dbAvailable = await isDbAvailable();

/** Same minimal direct-db workflow setup as the other workflow trigger
 * integration tests in this directory. */
async function createActiveWorkflow(db: TenantDb, params: { tenantId: string; triggerObjectType: string; triggerEvent: string }) {
  const workflow = await db.workflowDefinition.create({
    data: {
      tenantId: params.tenantId,
      name: "Test workflow",
      triggerObjectType: params.triggerObjectType,
      triggerEvent: params.triggerEvent,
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

describe.skipIf(!dbAvailable)("workflow triggers: Events tab (email/call/sms)", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("fires 'call_logged' when a call is manually logged against a record", async () => {
    tenantId = await createTestTenant();
    const { workflowId, recordId } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const workflow = await createActiveWorkflow(db, { tenantId, triggerObjectType: "contact", triggerEvent: "call_logged" });
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane", email: "jane@example.com" },
        actorType: "USER",
        actorId: "u1",
      });
      return { workflowId: workflow.id, recordId: record.id };
    });

    await withTenant(tenantId, (db) =>
      logEngagement(db, {
        tenantId,
        objectType: "contact",
        recordId,
        actorType: "USER",
        actorId: "u1",
        input: { type: "call", direction: "OUTBOUND", notes: "Left a voicemail" },
      }),
    );

    const runs = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(runs.runs).toHaveLength(1);
    expect(runs.runs[0]).toMatchObject({ status: "SUCCESS" });
  });

  it("fires 'call_logged' for an inbound call attributed to a known contact, not an unattributed one", async () => {
    tenantId = await createTestTenant();
    const workflowId = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const workflow = await createActiveWorkflow(db, { tenantId, triggerObjectType: "contact", triggerEvent: "call_logged" });
      await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane", email: "jane@example.com", phone: "5551234567" },
        actorType: "USER",
        actorId: "u1",
      });
      return workflow.id;
    });

    // Unattributed inbound call (no contact matches this number) - must NOT fire.
    await withTenant(tenantId, (db) =>
      recordInboundCall(db, { tenantId, fromNumber: "9998887777", toNumber: "4445556666", callSid: "CA_unattributed" }),
    );
    let runs = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(runs.runs).toHaveLength(0);

    // Attributed inbound call (matches the contact's phone) - must fire.
    await withTenant(tenantId, (db) =>
      recordInboundCall(db, { tenantId, fromNumber: "5551234567", toNumber: "4445556666", callSid: "CA_attributed" }),
    );
    runs = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(runs.runs).toHaveLength(1);
    expect(runs.runs[0]).toMatchObject({ status: "SUCCESS" });
  });

  it("fires 'sms_received' for an inbound text attributed to a known contact", async () => {
    tenantId = await createTestTenant();
    const workflowId = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const workflow = await createActiveWorkflow(db, { tenantId, triggerObjectType: "contact", triggerEvent: "sms_received" });
      await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane", email: "jane@example.com", phone: "5551234567" },
        actorType: "USER",
        actorId: "u1",
      });
      return workflow.id;
    });

    await withTenant(tenantId, (db) =>
      recordInboundSms(db, { tenantId, fromNumber: "5551234567", toNumber: "4445556666", body: "Hi there", messageSid: "SM1" }),
    );

    const runs = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId }));
    expect(runs.runs).toHaveLength(1);
    expect(runs.runs[0]).toMatchObject({ status: "SUCCESS" });
  });
});

describe.skipIf(!dbAvailable)("workflow triggers: email open/click (HTTP tracking routes)", () => {
  let tenantId: string;
  let app: Awaited<ReturnType<typeof buildServer>>;

  beforeAll(async () => {
    app = await buildServer();
  });

  afterAll(async () => {
    await app.close();
  });

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("fires 'email_opened' on the first pixel hit only, and 'email_clicked' on the first click-through only", async () => {
    tenantId = await createTestTenant();
    const { openedWorkflowId, clickedWorkflowId, logId } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const openedWorkflow = await createActiveWorkflow(db, { tenantId, triggerObjectType: "contact", triggerEvent: "email_opened" });
      const clickedWorkflow = await createActiveWorkflow(db, { tenantId, triggerObjectType: "contact", triggerEvent: "email_clicked" });
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane", email: "jane@example.com" },
        actorType: "USER",
        actorId: "u1",
      });
      const log = await db.emailSendLog.create({
        data: { tenantId, toAddress: "jane@example.com", subject: "Hi", status: "sent", recordId: record.id },
      });
      return { openedWorkflowId: openedWorkflow.id, clickedWorkflowId: clickedWorkflow.id, logId: log.id };
    });

    const open1 = await app.inject({ method: "GET", url: `/public/email/open/${logId}` });
    expect(open1.statusCode).toBe(200);
    const open2 = await app.inject({ method: "GET", url: `/public/email/open/${logId}` }); // re-fetch, e.g. a prefetching client
    expect(open2.statusCode).toBe(200);

    let openedRuns = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId: openedWorkflowId }));
    expect(openedRuns.runs).toHaveLength(1); // not 2 - only the first open fires
    expect(openedRuns.runs[0]).toMatchObject({ status: "SUCCESS" });

    const click1 = await app.inject({ method: "GET", url: `/public/email/click/${logId}?url=${encodeURIComponent("https://example.com")}` });
    expect(click1.statusCode).toBe(302);
    const click2 = await app.inject({ method: "GET", url: `/public/email/click/${logId}?url=${encodeURIComponent("https://example.com")}` });
    expect(click2.statusCode).toBe(302);

    const clickedRuns = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId: clickedWorkflowId }));
    expect(clickedRuns.runs).toHaveLength(1); // only the first click fires

    openedRuns = await withTenant(tenantId, (db) => listWorkflowRuns(db, { tenantId, workflowId: openedWorkflowId }));
    expect(openedRuns.runs).toHaveLength(1); // unaffected by the click
  });
});
