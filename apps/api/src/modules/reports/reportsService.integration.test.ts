import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getCommunicationsAnalytics, getOverview, getPropertyBreakdown } from "./reportsService.js";
import { createRecord } from "../records/recordsService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("reports", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("getOverview counts records per object type, including recency buckets", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      await createRecord(db, { tenantId, objectTypeId: contactType.id, properties: { first_name: "A" }, actorType: "USER", actorId: "test" });
      await createRecord(db, { tenantId, objectTypeId: contactType.id, properties: { first_name: "B" }, actorType: "USER", actorId: "test" });

      const overview = await getOverview(db, tenantId, { isAdminOrOwner: true, teamIds: [] });
      const contactRow = overview.find((r) => r.objectTypeName === "contact");
      expect(contactRow?.total).toBe(2);
      expect(contactRow?.createdLast7Days).toBe(2);
      expect(contactRow?.createdLast30Days).toBe(2);

      const dealRow = overview.find((r) => r.objectTypeName === "deal");
      expect(dealRow?.total).toBe(0);
    });
  });

  it("getPropertyBreakdown groups records by a property's value", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const dealType = await getObjectTypeByName(db, tenantId, "deal");
      await createRecord(db, { tenantId, objectTypeId: dealType.id, properties: { name: "A", amount: 10 }, actorType: "USER", actorId: "test" });
      await createRecord(db, { tenantId, objectTypeId: dealType.id, properties: { name: "B", amount: 20 }, actorType: "USER", actorId: "test" });
      await createRecord(db, { tenantId, objectTypeId: dealType.id, properties: { name: "C" }, actorType: "USER", actorId: "test" });

      const breakdown = await getPropertyBreakdown(db, {
        tenantId,
        objectTypeName: "deal",
        propertyName: "amount",
        viewer: { isAdminOrOwner: true, teamIds: [] },
      });
      expect(breakdown.total).toBe(3);
      const values = breakdown.breakdown.map((b) => b.value).sort();
      expect(values).toEqual(["(empty)", "10", "20"]);
    });
  });

  it("getCommunicationsAnalytics returns all zeros (never NaN) for a brand new tenant", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      const result = await getCommunicationsAnalytics(db, tenantId);
      expect(result).toEqual({
        email: { attempted: 0, openRatePct: 0, clickRatePct: 0, failedRatePct: 0, weeklyTrend: [] },
        calls: { total: 0, outboundCount: 0, inboundCount: 0, connectRatePct: 0, noAnswerRatePct: 0, avgDurationSeconds: 0, weeklyTrend: [] },
        sms: { attempted: 0, deliveredRatePct: 0, failedRatePct: 0, totalReceived: 0, currentOptOuts: 0, weeklyTrend: [] },
      });
    });
  });

  it("getCommunicationsAnalytics computes exact percentages from known rows", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      // Email: 2 sent (1 opened, 1 clicked), 1 failed, 1 suppressed -> 4 attempted
      await db.emailSendLog.create({
        data: { tenantId, toAddress: "a@example.com", subject: "A", status: "sent", openedAt: new Date(), clickCount: 1 },
      });
      await db.emailSendLog.create({ data: { tenantId, toAddress: "b@example.com", subject: "B", status: "sent" } });
      await db.emailSendLog.create({ data: { tenantId, toAddress: "c@example.com", subject: "C", status: "failed" } });
      await db.emailSendLog.create({ data: { tenantId, toAddress: "d@example.com", subject: "D", status: "suppressed" } });

      // Calls: 2 outbound (1 completed, 1 no-answer), 1 inbound
      await db.callActivity.create({
        data: { tenantId, direction: "OUTBOUND", fromNumber: "+1", toNumber: "+2", status: "COMPLETED", durationSeconds: 100, createdBy: "u1" },
      });
      await db.callActivity.create({
        data: { tenantId, direction: "OUTBOUND", fromNumber: "+1", toNumber: "+3", status: "NO_ANSWER", createdBy: "u1" },
      });
      await db.callActivity.create({
        data: { tenantId, direction: "INBOUND", fromNumber: "+4", toNumber: "+1", status: "COMPLETED", durationSeconds: 50, createdBy: "system:inbound_call" },
      });

      // SMS: 2 outbound (1 delivered, 1 failed), 1 inbound, 1 current opt-out
      await db.smsMessage.create({
        data: { tenantId, direction: "OUTBOUND", fromNumber: "+1", toNumber: "+2", body: "hi", status: "DELIVERED", createdBy: "u1" },
      });
      await db.smsMessage.create({
        data: { tenantId, direction: "OUTBOUND", fromNumber: "+1", toNumber: "+3", body: "hi", status: "FAILED", createdBy: "u1" },
      });
      await db.smsMessage.create({
        data: { tenantId, direction: "INBOUND", fromNumber: "+3", toNumber: "+1", body: "stop", status: "RECEIVED", createdBy: "system:inbound_sms" },
      });
      await db.smsOptOut.create({ data: { tenantId, phoneNumber: "3", optedOutAt: new Date() } });

      const result = await getCommunicationsAnalytics(db, tenantId);

      expect(result.email).toMatchObject({ attempted: 4, openRatePct: 50, clickRatePct: 50, failedRatePct: 50 });
      expect(result.calls).toMatchObject({
        total: 3,
        outboundCount: 2,
        inboundCount: 1,
        connectRatePct: 50,
        noAnswerRatePct: 50,
        avgDurationSeconds: 75, // (100 + 50) / 2, both directions
      });
      expect(result.sms).toMatchObject({ attempted: 2, deliveredRatePct: 50, failedRatePct: 50, totalReceived: 1, currentOptOuts: 1 });

      // All created "now" - each shows up in this week's single trend bucket.
      expect(result.email.weeklyTrend).toHaveLength(1);
      expect(result.email.weeklyTrend[0].value).toBe(2); // only the 2 "sent" rows count toward the trend
      expect(result.calls.weeklyTrend[0].value).toBe(3);
      expect(result.sms.weeklyTrend[0].value).toBe(2); // only outbound counts toward the sms trend
    });
  });

  it("getCommunicationsAnalytics excludes rows older than 12 weeks from weeklyTrend but still counts them in totals", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      const old = new Date(Date.now() - 100 * 24 * 3600_000); // ~14 weeks ago
      await db.emailSendLog.create({ data: { tenantId, toAddress: "old@example.com", subject: "Old", status: "sent", createdAt: old } });
      await db.emailSendLog.create({ data: { tenantId, toAddress: "new@example.com", subject: "New", status: "sent" } });

      const result = await getCommunicationsAnalytics(db, tenantId);
      expect(result.email.attempted).toBe(2); // both counted in the all-time total
      expect(result.email.weeklyTrend).toHaveLength(1); // only the recent one in the trend
      expect(result.email.weeklyTrend[0].value).toBe(1);
    });
  });
});
