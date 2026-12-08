import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { createRecord } from "../records/recordsService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import {
  findDefaultForwardingNumber,
  InvalidCallOutcomeError,
  recordInboundCall,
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
