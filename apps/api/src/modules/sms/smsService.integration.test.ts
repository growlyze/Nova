import { afterEach, describe, expect, it, vi } from "vitest";
import { withTenant, type TenantDb } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { createRecord } from "../records/recordsService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { encryptSecret } from "../../lib/crypto.js";
import { SmsOptedOutError, recordInboundSms, recordSmsStatusWebhook, sendSms } from "./smsService.js";

const dbAvailable = await isDbAvailable();

async function connectTestTwilio(db: TenantDb, tenantId: string) {
  return db.twilioConnection.create({
    data: {
      tenantId,
      accountSid: "AC_test",
      authTokenEnc: encryptSecret("test_auth_token"),
      fromNumber: "+15559998888",
      phoneNumberSid: "PN_test",
    },
  });
}

describe.skipIf(!dbAvailable)("sendSms", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
    vi.unstubAllGlobals();
  });

  it("throws TwilioNotConnectedError when no connection exists, without creating any row", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      await expect(
        sendSms(db, { tenantId, toNumber: "+15551234567", body: "hi", actorId: "test" }),
      ).rejects.toThrow("not connected");
      expect(await db.smsMessage.count()).toBe(0);
    });
  });

  it("throws SmsOptedOutError for an opted-out number, without creating any row", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      await connectTestTwilio(db, tenantId);
      await db.smsOptOut.create({ data: { tenantId, phoneNumber: "15551234567", optedOutAt: new Date() } });

      await expect(
        sendSms(db, { tenantId, toNumber: "+1 (555) 123-4567", body: "hi", actorId: "test" }),
      ).rejects.toThrow(SmsOptedOutError);
      expect(await db.smsMessage.count()).toBe(0);
    });
  });

  it("persists a SENT message on a successful Twilio send", async () => {
    tenantId = await createTestTenant();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({ sid: "SM_test_123" }) }),
    );

    const result = await withTenant(tenantId, async (db) => {
      await connectTestTwilio(db, tenantId);
      return sendSms(db, { tenantId, toNumber: "+15551234567", body: "hi there", actorId: "test" });
    });

    expect(result.status).toBe("SENT");
    expect(result.externalMessageSid).toBe("SM_test_123");
  });

  it("persists a FAILED message with the error when Twilio rejects the send", async () => {
    tenantId = await createTestTenant();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 400, json: async () => ({ message: "Invalid 'To' Phone Number" }) }),
    );

    const result = await withTenant(tenantId, async (db) => {
      await connectTestTwilio(db, tenantId);
      return sendSms(db, { tenantId, toNumber: "not-a-number", body: "hi there", actorId: "test" });
    });

    expect(result.status).toBe("FAILED");
    expect(result.errorCode).toContain("Invalid");
  });
});

describe.skipIf(!dbAvailable)("recordInboundSms", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("opts a number out on STOP and returns the unsubscribe confirmation", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      const result = await recordInboundSms(db, {
        tenantId,
        fromNumber: "+15551234567",
        toNumber: "+15559998888",
        body: "stop",
        messageSid: "SM_in_1",
      });
      expect(result.autoReplyBody).toContain("unsubscribed");

      const optOut = await db.smsOptOut.findUnique({ where: { tenantId_phoneNumber: { tenantId, phoneNumber: "15551234567" } } });
      expect(optOut?.optedInAt).toBeNull();
    });
  });

  it("is idempotent when STOP arrives from an already-opted-out number", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      await recordInboundSms(db, { tenantId, fromNumber: "+15551234567", toNumber: "+15559998888", body: "STOP", messageSid: "SM_in_1" });
      await recordInboundSms(db, { tenantId, fromNumber: "+15551234567", toNumber: "+15559998888", body: "STOP", messageSid: "SM_in_2" });

      const optOuts = await db.smsOptOut.findMany({ where: { tenantId, phoneNumber: "15551234567" } });
      expect(optOuts).toHaveLength(1);
      expect(optOuts[0].optedInAt).toBeNull();
    });
  });

  it("clears the opt-out when START follows a STOP", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      await recordInboundSms(db, { tenantId, fromNumber: "+15551234567", toNumber: "+15559998888", body: "STOP", messageSid: "SM_in_1" });
      const result = await recordInboundSms(db, {
        tenantId,
        fromNumber: "+15551234567",
        toNumber: "+15559998888",
        body: "START",
        messageSid: "SM_in_2",
      });
      expect(result.autoReplyBody).toContain("resubscribed");

      const optOut = await db.smsOptOut.findUnique({ where: { tenantId_phoneNumber: { tenantId, phoneNumber: "15551234567" } } });
      expect(optOut?.optedInAt).not.toBeNull();
    });
  });

  it("returns a HELP auto-reply without changing opt-out state", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      const result = await recordInboundSms(db, {
        tenantId,
        fromNumber: "+15551234567",
        toNumber: "+15559998888",
        body: "help",
        messageSid: "SM_in_1",
      });
      expect(result.autoReplyBody).toContain("support");
      expect(await db.smsOptOut.count()).toBe(0);
    });
  });

  it("attributes a normal inbound message to a contact by phone and has no auto-reply", async () => {
    tenantId = await createTestTenant();
    const contactId = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const contact = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { email: "jane@example.com", phone: "+1 (555) 123-4567" },
        actorType: "SYSTEM",
        actorId: "test",
      });
      return contact.id;
    });

    await withTenant(tenantId, async (db) => {
      const result = await recordInboundSms(db, {
        tenantId,
        fromNumber: "+15551234567",
        toNumber: "+15559998888",
        body: "Interested, tell me more",
        messageSid: "SM_in_1",
      });
      expect(result.autoReplyBody).toBeUndefined();
      expect(result.message.recordId).toBe(contactId);
      expect(result.message.direction).toBe("INBOUND");
      expect(result.message.status).toBe("RECEIVED");
    });
  });
});

describe.skipIf(!dbAvailable)("recordSmsStatusWebhook", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("updates status by externalMessageSid", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      await connectTestTwilio(db, tenantId);
      const message = await db.smsMessage.create({
        data: {
          tenantId,
          direction: "OUTBOUND",
          fromNumber: "+15559998888",
          toNumber: "+15551234567",
          body: "hi",
          status: "SENT",
          externalMessageSid: "SM_status_1",
          createdBy: "test",
        },
      });

      await recordSmsStatusWebhook(db, { tenantId, messageSid: "SM_status_1", status: "delivered" });
      const updated = await db.smsMessage.findUniqueOrThrow({ where: { id: message.id } });
      expect(updated.status).toBe("DELIVERED");
    });
  });

  it("no-ops silently when no message matches the sid", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      await expect(recordSmsStatusWebhook(db, { tenantId, messageSid: "SM_missing", status: "delivered" })).resolves.toBeUndefined();
    });
  });
});
