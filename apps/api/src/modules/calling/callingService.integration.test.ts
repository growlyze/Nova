import { afterEach, describe, expect, it, vi } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { createRecord } from "../records/recordsService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { encryptSecret } from "../../lib/crypto.js";
import { listNotifications } from "../notifications/notificationsService.js";
import {
  fetchRecordingAudio,
  findDefaultForwardingNumber,
  getCallOutcomeAnalytics,
  getCallRecordingTarget,
  InvalidCallOutcomeError,
  recordInboundCall,
  RecordingNotAvailableError,
  renderBridgeTwiml,
  renderInboundTwiml,
  setCallOutcome,
} from "./callingService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("inbound call tracking", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("attributes an inbound call to a Contact by phone number, tolerating formatting differences", async () => {
    tenantId = await createTestTenant();

    const contactId = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const contact = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { email: "caller@example.com", phone: "+1 (555) 123-4567" },
        actorType: "SYSTEM",
        actorId: "test",
      });
      return contact.id;
    });

    await withTenant(tenantId, async (db) => {
      // Caller's number formatted completely differently (as Twilio's own
      // From param would arrive, E.164) - must still match on digits alone.
      const call = await recordInboundCall(db, {
        tenantId,
        fromNumber: "+15551234567",
        toNumber: "+15559998888",
        callSid: "CA_test_inbound_1",
      });
      expect(call.direction).toBe("INBOUND");
      expect(call.recordId).toBe(contactId);
      expect(call.status).toBe("IN_PROGRESS");
    });
  });

  it("leaves recordId null for a caller that doesn't match any contact", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const call = await recordInboundCall(db, {
        tenantId,
        fromNumber: "+19995551111",
        toNumber: "+15559998888",
        callSid: "CA_test_inbound_2",
      });
      expect(call.recordId).toBeNull();
    });
  });

  it("prefers an owner's forwarding number, then an admin's, then anyone's", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      await db.user.create({
        data: { tenantId, email: "member@example.com", name: "Member", role: "member", passwordHash: "x", callForwardingNumber: "+15550000001" },
      });
      expect(await findDefaultForwardingNumber(db, tenantId)).toBe("+15550000001");

      await db.user.create({
        data: { tenantId, email: "admin@example.com", name: "Admin", role: "admin", passwordHash: "x", callForwardingNumber: "+15550000002" },
      });
      expect(await findDefaultForwardingNumber(db, tenantId)).toBe("+15550000002");

      await db.user.create({
        data: { tenantId, email: "owner@example.com", name: "Owner", role: "owner", passwordHash: "x", callForwardingNumber: "+15550000003" },
      });
      expect(await findDefaultForwardingNumber(db, tenantId)).toBe("+15550000003");
    });
  });

  it("returns null when nobody has set a forwarding number", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      await db.user.create({ data: { tenantId, email: "nobody@example.com", name: "Nobody", role: "owner", passwordHash: "x" } });
      expect(await findDefaultForwardingNumber(db, tenantId)).toBeNull();
    });
  });
});

describe.skipIf(!dbAvailable)("inbound call record-pop notification (added 2026-12-18)", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("notifies the default forwarding user with the matched contact's name and a link to their record", async () => {
    tenantId = await createTestTenant();

    const { contactId, forwardingUserId } = await withTenant(tenantId, async (db) => {
      const owner = await db.user.create({
        data: { tenantId, email: "owner@example.com", name: "Owner", role: "owner", passwordHash: "x", callForwardingNumber: "+15550000003" },
      });
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const contact = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { email: "caller@example.com", first_name: "Jane Caller", phone: "+15551234567" },
        primaryLabel: "Jane Caller",
        actorType: "SYSTEM",
        actorId: "test",
      });
      return { contactId: contact.id, forwardingUserId: owner.id };
    });

    await withTenant(tenantId, (db) =>
      recordInboundCall(db, { tenantId, fromNumber: "+15551234567", toNumber: "+15559998888", callSid: "CA_test_pop_1" }),
    );

    const notifications = await withTenant(tenantId, (db) => listNotifications(db, { tenantId, userId: forwardingUserId }));
    expect(notifications).toHaveLength(1);
    expect(notifications[0].type).toBe("inbound_call");
    expect(notifications[0].message).toContain("Jane Caller");
    expect(notifications[0].linkUrl).toBe(`/objects/contact/${contactId}`);
  });

  it("notifies with the raw phone number and no link when the caller doesn't match any contact", async () => {
    tenantId = await createTestTenant();

    const forwardingUserId = await withTenant(tenantId, async (db) => {
      const owner = await db.user.create({
        data: { tenantId, email: "owner@example.com", name: "Owner", role: "owner", passwordHash: "x", callForwardingNumber: "+15550000003" },
      });
      return owner.id;
    });

    await withTenant(tenantId, (db) =>
      recordInboundCall(db, { tenantId, fromNumber: "+19995551111", toNumber: "+15559998888", callSid: "CA_test_pop_2" }),
    );

    const notifications = await withTenant(tenantId, (db) => listNotifications(db, { tenantId, userId: forwardingUserId }));
    expect(notifications).toHaveLength(1);
    expect(notifications[0].message).toBe("Incoming call from +19995551111");
    expect(notifications[0].linkUrl).toBeNull();
  });

  it("never throws when nobody has a forwarding number set - the call is still logged with no notification", async () => {
    tenantId = await createTestTenant();

    const call = await withTenant(tenantId, (db) =>
      recordInboundCall(db, { tenantId, fromNumber: "+19995551111", toNumber: "+15559998888", callSid: "CA_test_pop_3" }),
    );
    expect(call.status).toBe("IN_PROGRESS");
  });
});

describe.skipIf(!dbAvailable)("setCallOutcome", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("sets and clears an outcome on a real (Twilio-tracked) call after the fact", async () => {
    tenantId = await createTestTenant();
    const callId = await withTenant(tenantId, async (db) => {
      const call = await recordInboundCall(db, {
        tenantId,
        fromNumber: "+15551230000",
        toNumber: "+15559998888",
        callSid: "CA_test_outcome_1",
      });
      return call.id;
    });

    const withOutcome = await withTenant(tenantId, (db) =>
      setCallOutcome(db, { tenantId, callId, outcome: "connected", actorType: "USER", actorId: "u1" }),
    );
    expect(withOutcome.outcome).toBe("connected");

    const cleared = await withTenant(tenantId, (db) =>
      setCallOutcome(db, { tenantId, callId, outcome: null, actorType: "USER", actorId: "u1" }),
    );
    expect(cleared.outcome).toBeNull();
  });

  it("rejects an outcome that isn't one of the fixed CALL_OUTCOMES values", async () => {
    tenantId = await createTestTenant();
    const callId = await withTenant(tenantId, async (db) => {
      const call = await recordInboundCall(db, {
        tenantId,
        fromNumber: "+15551230000",
        toNumber: "+15559998888",
        callSid: "CA_test_outcome_2",
      });
      return call.id;
    });

    await withTenant(tenantId, (db) =>
      // @ts-expect-error - deliberately invalid, same as a raw API caller would send
      expect(setCallOutcome(db, { tenantId, callId, outcome: "not_a_real_outcome", actorType: "USER", actorId: "u1" })).rejects.toThrow(
        InvalidCallOutcomeError,
      ),
    );
  });
});

describe("renderBridgeTwiml", () => {
  it("turns on dual-channel call recording so recordCallStatusWebhook's recordingUrl can ever have a value", () => {
    const xml = renderBridgeTwiml("+15551112222", "+15559998888");
    expect(xml).toContain('record="record-from-answer-dual"');
    expect(xml).toContain('<Dial callerId="+15559998888" record="record-from-answer-dual">+15551112222</Dial>');
  });
});

describe.skipIf(!dbAvailable)("call recording playback & outcome analytics", () => {
  let tenantId: string;

  afterEach(async () => {
    vi.unstubAllGlobals();
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("getCallRecordingTarget rejects a call with no stored recording", async () => {
    tenantId = await createTestTenant();
    const callId = await withTenant(tenantId, async (db) => {
      const call = await recordInboundCall(db, { tenantId, fromNumber: "+15551230000", toNumber: "+15559998888", callSid: "CA_no_rec" });
      return call.id;
    });

    await withTenant(tenantId, (db) =>
      expect(getCallRecordingTarget(db, { tenantId, callId })).rejects.toThrow(RecordingNotAvailableError),
    );
  });

  it("getCallRecordingTarget resolves the stored recording URL and decrypted Twilio credentials", async () => {
    tenantId = await createTestTenant();
    const { callId } = await withTenant(tenantId, async (db) => {
      await db.twilioConnection.create({
        data: { tenantId, accountSid: "AC_test", authTokenEnc: encryptSecret("secret-token"), fromNumber: "+15559998888", phoneNumberSid: "PN_test" },
      });
      const call = await db.callActivity.create({
        data: {
          tenantId,
          direction: "OUTBOUND",
          fromNumber: "+15559998888",
          toNumber: "+15551230000",
          status: "COMPLETED",
          recordingUrl: "https://api.twilio.com/2010-04-01/Accounts/AC_test/Recordings/RE_test",
          createdBy: "u1",
        },
      });
      return { callId: call.id };
    });

    const target = await withTenant(tenantId, (db) => getCallRecordingTarget(db, { tenantId, callId }));
    expect(target.recordingUrl).toBe("https://api.twilio.com/2010-04-01/Accounts/AC_test/Recordings/RE_test");
    expect(target.accountSid).toBe("AC_test");
    expect(target.authToken).toBe("secret-token");
  });

  it("fetchRecordingAudio appends .mp3 and sends Basic auth, returning the audio bytes", async () => {
    tenantId = ""; // pure test, no tenant created - don't let a prior test's tenantId leak into afterEach's cleanup
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new TextEncoder().encode("fake-audio-bytes").buffer });
    vi.stubGlobal("fetch", fetchMock);

    const audio = await fetchRecordingAudio({
      recordingUrl: "https://api.twilio.com/2010-04-01/Accounts/AC_test/Recordings/RE_test",
      accountSid: "AC_test",
      authToken: "secret-token",
    });

    expect(audio.toString()).toBe("fake-audio-bytes");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.twilio.com/2010-04-01/Accounts/AC_test/Recordings/RE_test.mp3",
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: expect.stringContaining("Basic ") }) }),
    );
  });

  it("fetchRecordingAudio throws RecordingNotAvailableError when Twilio refuses the download", async () => {
    tenantId = ""; // pure test, no tenant created - don't let a prior test's tenantId leak into afterEach's cleanup
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 404 }));
    await expect(
      fetchRecordingAudio({ recordingUrl: "https://api.twilio.com/2010-04-01/Accounts/AC_test/Recordings/RE_missing", accountSid: "AC_test", authToken: "x" }),
    ).rejects.toThrow(RecordingNotAvailableError);
  });

  it("getCallOutcomeAnalytics counts outcomes, total talk time, and recorded calls", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      await db.callActivity.createMany({
        data: [
          {
            tenantId,
            direction: "OUTBOUND",
            fromNumber: "+1",
            toNumber: "+2",
            status: "COMPLETED",
            outcome: "connected",
            durationSeconds: 120,
            recordingUrl: "https://api.twilio.com/x/Recordings/1",
            createdBy: "u1",
          },
          {
            tenantId,
            direction: "OUTBOUND",
            fromNumber: "+1",
            toNumber: "+3",
            status: "NO_ANSWER",
            outcome: "no_answer",
            durationSeconds: null,
            createdBy: "u1",
          },
          { tenantId, direction: "INBOUND", fromNumber: "+4", toNumber: "+1", status: "COMPLETED", durationSeconds: 30, createdBy: "system" },
        ],
      });
    });

    const analytics = await withTenant(tenantId, (db) => getCallOutcomeAnalytics(db, tenantId));
    expect(analytics.totalCalls).toBe(3);
    expect(analytics.outcomeCounts.connected).toBe(1);
    expect(analytics.outcomeCounts.no_answer).toBe(1);
    expect(analytics.outcomeCounts.not_set).toBe(1);
    expect(analytics.totalTalkTimeSeconds).toBe(150);
    expect(analytics.recordedCallCount).toBe(1);
  });
});

describe("renderInboundTwiml", () => {
  it("dials the forwarding number when one is available", () => {
    const xml = renderInboundTwiml({ brandName: "Nova", forwardToNumber: "+15551112222", fromNumber: "+15559998888" });
    expect(xml).toContain("<Dial callerId=\"+15559998888\">+15551112222</Dial>");
    expect(xml).toContain("Thanks for calling Nova.");
  });

  it("says nobody is available instead of dialing nothing", () => {
    const xml = renderInboundTwiml({ brandName: "Nova", forwardToNumber: null, fromNumber: "+15559998888" });
    expect(xml).not.toContain("<Dial");
    expect(xml).toContain("No one is available");
  });
});
