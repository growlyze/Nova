import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { getRecord } from "../records/recordsService.js";
import { createRecord } from "../records/recordsService.js";
import { getLastActivityTimestamps, getRecordTimeline, identifyVisitor, recordTrackingEvent } from "./trackingService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("website visitor tracking", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("logs anonymous page views against a stable visitor, and merges them onto a Contact once identified", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const visitorToken = "test-visitor-token-1";

      // Two anonymous page views, same token - before any Contact exists.
      await recordTrackingEvent(db, { tenantId, visitorToken, url: "https://example.com/pricing" });
      await recordTrackingEvent(db, { tenantId, visitorToken, url: "https://example.com/about" });

      const visitorBefore = await db.trackingVisitor.findUniqueOrThrow({ where: { token: visitorToken } });
      expect(visitorBefore.recordId).toBeNull();
      expect(await db.trackingEvent.count({ where: { tenantId, visitorId: visitorBefore.id } })).toBe(2);

      // Identifying by email creates a new Contact and merges this
      // visitor's entire prior history onto it in one step.
      const identified = await identifyVisitor(db, {
        tenantId,
        visitorToken,
        email: "visitor@example.com",
        name: "A Visitor",
      });
      expect(identified.recordId).not.toBeNull();

      const contact = await getRecord(db, tenantId, identified.recordId as string, { isAdminOrOwner: true, teamIds: [] });
      expect(contact.properties).toMatchObject({ email: "visitor@example.com" });

      const timeline = await getRecordTimeline(db, tenantId, identified.recordId as string);
      // 2 page views + the identify event itself.
      expect(timeline.filter((e) => e.kind === "page_view")).toHaveLength(2);
      expect(timeline.filter((e) => e.kind === "identify")).toHaveLength(1);

      // A later page view from the SAME token is now directly attributable
      // too, without needing to identify again.
      await recordTrackingEvent(db, { tenantId, visitorToken, url: "https://example.com/contact" });
      const timelineAfter = await getRecordTimeline(db, tenantId, identified.recordId as string);
      expect(timelineAfter.filter((e) => e.kind === "page_view")).toHaveLength(3);
    });
  });

  it("identifying twice never re-derives a second Contact for the same visitor", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const visitorToken = "test-visitor-token-2";
      const first = await identifyVisitor(db, { tenantId, visitorToken, email: "a@example.com" });
      const second = await identifyVisitor(db, { tenantId, visitorToken, email: "totally-different@example.com" });

      expect(second.recordId).toBe(first.recordId);

      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const contacts = await db.crmRecord.findMany({ where: { tenantId, objectTypeId: contactType.id } });
      expect(contacts).toHaveLength(1);
    });
  });

  it("identify with an email matching an EXISTING Contact attaches to that same record, not a new one", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const firstToken = "test-visitor-token-3a";
      const identifiedFirst = await identifyVisitor(db, { tenantId, visitorToken: firstToken, email: "shared@example.com" });

      const secondToken = "test-visitor-token-3b";
      const identifiedSecond = await identifyVisitor(db, { tenantId, visitorToken: secondToken, email: "shared@example.com" });

      expect(identifiedSecond.recordId).toBe(identifiedFirst.recordId);
    });
  });
});

describe.skipIf(!dbAvailable)("getLastActivityTimestamps", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("returns the most recent activity across notes/calls/sms/email/audit per record, falling back to the creation audit entry when there's no other activity", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const dealType = await getObjectTypeByName(db, tenantId, "deal");

      const withNote = await createRecord(db, {
        tenantId,
        objectTypeId: dealType.id,
        properties: { name: "Has a note" },
        actorType: "USER",
        actorId: "u1",
      });
      const withCall = await createRecord(db, {
        tenantId,
        objectTypeId: dealType.id,
        properties: { name: "Has a call" },
        actorType: "USER",
        actorId: "u1",
      });
      const withNothing = await createRecord(db, {
        tenantId,
        objectTypeId: dealType.id,
        properties: { name: "Nothing yet" },
        actorType: "USER",
        actorId: "u1",
      });

      // createRecord() itself writes a real-time "record.create" AuditLog
      // entry for each record above, so every timestamp below must be
      // anchored forward from here to be unambiguously newer than that.
      const afterSetup = new Date();

      const noteTime = new Date(afterSetup.getTime() + 1000);
      await db.note.create({
        data: { tenantId, recordId: withNote.id, body: "A note", authorType: "USER", authorId: "u1", createdAt: noteTime },
      });

      const olderCallTime = new Date(afterSetup.getTime() + 2000);
      const newerCallTime = new Date(afterSetup.getTime() + 5000);
      // Insert the chronologically newer call first, to prove the result
      // reflects actual activity time, not insertion order.
      await db.callActivity.create({
        data: {
          tenantId,
          recordId: withCall.id,
          direction: "OUTBOUND",
          fromNumber: "+15550000001",
          toNumber: "+15550000002",
          status: "COMPLETED",
          createdBy: "u1",
          createdAt: newerCallTime,
        },
      });
      await db.callActivity.create({
        data: {
          tenantId,
          recordId: withCall.id,
          direction: "OUTBOUND",
          fromNumber: "+15550000001",
          toNumber: "+15550000002",
          status: "COMPLETED",
          createdBy: "u1",
          createdAt: olderCallTime,
        },
      });

      const result = await getLastActivityTimestamps(db, tenantId, [withNote.id, withCall.id, withNothing.id]);

      expect(result[withNote.id]?.getTime()).toBe(noteTime.getTime());
      // Picks the NEWER of the two calls, not the first/last inserted.
      expect(result[withCall.id]?.getTime()).toBe(newerCallTime.getTime());
      // No notes/calls/sms/email of its own - falls back to its own
      // "record.create" audit entry rather than null, since that entry
      // genuinely is the most recent (only) activity on this record.
      expect(result[withNothing.id]).not.toBeNull();
      expect(result[withNothing.id]!.getTime()).toBeLessThan(noteTime.getTime());
    });
  });

  it("returns an empty object for an empty input list, without querying anything", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      expect(await getLastActivityTimestamps(db, tenantId, [])).toEqual({});
    });
  });
});
