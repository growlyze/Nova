import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkflowAction as WorkflowActionRow } from "@prisma/client";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { setSlackWebhookUrl } from "../slack/slackIntegrationService.js";
import { encryptSecret } from "../../lib/crypto.js";
import { runAction, type TriggerContext } from "./workflowEngine.js";

vi.mock("../../lib/safeFetch.js", () => ({ safeFetch: vi.fn() }));
const { safeFetch } = await import("../../lib/safeFetch.js");
const mockedSafeFetch = vi.mocked(safeFetch);

const dbAvailable = await isDbAvailable();

function slackAction(template: string): WorkflowActionRow {
  return {
    id: "action-1",
    workflowId: "workflow-1",
    order: 0,
    actionType: "send_slack_message",
    config: { template },
    scopeConfig: { target: "self" },
    condition: null,
  } as unknown as WorkflowActionRow;
}

describe.skipIf(!dbAvailable)("workflowEngine - send_slack_message action", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
    mockedSafeFetch.mockReset();
  });

  it("throws a clear error when Slack isn't connected for this tenant", async () => {
    tenantId = await createTestTenant();
    const ctx = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { email: "a@example.com" },
        actorType: "SYSTEM",
        actorId: "test",
      });
      return { tenantId, objectTypeId: contactType.id, recordId: record.id, actorType: "SYSTEM", actorId: "test" } as TriggerContext;
    });

    await withTenant(tenantId, (db) => expect(runAction(db, slackAction("Hi {{email}}"), ctx, 0)).rejects.toThrow("not connected"));
    expect(mockedSafeFetch).not.toHaveBeenCalled();
  });

  it("renders the template from the record's properties and posts it when Slack is connected", async () => {
    tenantId = await createTestTenant();
    const ctx = await withTenant(tenantId, async (db) => {
      await setSlackWebhookUrl(db, {
        tenantId,
        webhookUrl: "https://hooks.slack.com/services/T000/B000/abcdef123456",
        actorId: "test",
      });
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { email: "jane@example.com" },
        actorType: "SYSTEM",
        actorId: "test",
      });
      return { tenantId, objectTypeId: contactType.id, recordId: record.id, actorType: "SYSTEM", actorId: "test" } as TriggerContext;
    });

    mockedSafeFetch.mockResolvedValueOnce({ ok: true } as Response);
    await withTenant(tenantId, (db) => runAction(db, slackAction("New contact: {{email}}"), ctx, 0));

    expect(mockedSafeFetch).toHaveBeenCalledWith(
      "https://hooks.slack.com/services/T000/B000/abcdef123456",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ text: "New contact: jane@example.com" }) }),
    );
  });

  it("throws a clear error when Slack rejects the message", async () => {
    tenantId = await createTestTenant();
    const ctx = await withTenant(tenantId, async (db) => {
      await setSlackWebhookUrl(db, {
        tenantId,
        webhookUrl: "https://hooks.slack.com/services/T000/B000/abcdef123456",
        actorId: "test",
      });
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { email: "a@example.com" },
        actorType: "SYSTEM",
        actorId: "test",
      });
      return { tenantId, objectTypeId: contactType.id, recordId: record.id, actorType: "SYSTEM", actorId: "test" } as TriggerContext;
    });

    mockedSafeFetch.mockResolvedValueOnce({ ok: false, status: 500 } as Response);
    await withTenant(tenantId, (db) => expect(runAction(db, slackAction("hi"), ctx, 0)).rejects.toThrow("failed with status 500"));
  });
});

function smsAction(body: string): WorkflowActionRow {
  return {
    id: "action-sms-1",
    workflowId: "workflow-1",
    order: 0,
    actionType: "send_sms",
    config: { body },
    scopeConfig: { target: "self" },
    condition: null,
  } as unknown as WorkflowActionRow;
}

describe.skipIf(!dbAvailable)("workflowEngine - send_sms action", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
    vi.unstubAllGlobals();
  });

  it("throws a clear error when the record has no phone property", async () => {
    tenantId = await createTestTenant();
    const ctx = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { email: "a@example.com" },
        actorType: "SYSTEM",
        actorId: "test",
      });
      return { tenantId, objectTypeId: contactType.id, recordId: record.id, actorType: "SYSTEM", actorId: "test" } as TriggerContext;
    });

    await withTenant(tenantId, (db) => expect(runAction(db, smsAction("Hi {{email}}"), ctx, 0)).rejects.toThrow('no "phone" property'));
  });

  it("throws a clear error when Twilio isn't connected for this tenant", async () => {
    tenantId = await createTestTenant();
    const ctx = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { email: "a@example.com", phone: "+15551234567" },
        actorType: "SYSTEM",
        actorId: "test",
      });
      return { tenantId, objectTypeId: contactType.id, recordId: record.id, actorType: "SYSTEM", actorId: "test" } as TriggerContext;
    });

    await withTenant(tenantId, (db) => expect(runAction(db, smsAction("Hi {{email}}"), ctx, 0)).rejects.toThrow("not connected"));
  });

  it("renders the template and sends when Twilio is connected, and throws when the send fails", async () => {
    tenantId = await createTestTenant();
    const ctx = await withTenant(tenantId, async (db) => {
      await db.twilioConnection.create({
        data: {
          tenantId,
          accountSid: "AC_test",
          authTokenEnc: encryptSecret("test_auth_token"),
          fromNumber: "+15559998888",
          phoneNumberSid: "PN_test",
        },
      });
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { email: "jane@example.com", phone: "+15551234567" },
        actorType: "SYSTEM",
        actorId: "test",
      });
      return { tenantId, objectTypeId: contactType.id, recordId: record.id, actorType: "SYSTEM", actorId: "test" } as TriggerContext;
    });

    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 400, json: async () => ({ message: "Invalid number" }) });
    vi.stubGlobal("fetch", fetchMock);
    await withTenant(tenantId, (db) =>
      expect(runAction(db, smsAction("Hi {{email}}"), ctx, 0)).rejects.toThrow("send_sms to +15551234567 failed"),
    );

    const requestBody = String(fetchMock.mock.calls[0][1].body);
    expect(requestBody).toContain(new URLSearchParams({ Body: "Hi jane@example.com" }).toString());
  });
});
