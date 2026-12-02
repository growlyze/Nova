import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { getRecord } from "../records/recordsService.js";
import { getRecordTimeline, identifyVisitor, recordTrackingEvent } from "./trackingService.js";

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
