import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { getRecordTimeline } from "../tracking/trackingService.js";
import {
  createDocumentShare,
  createSalesDocument,
  getPublicDocumentShare,
  listDocumentShares,
  recordDocumentView,
} from "./salesDocumentsService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("per-recipient document share tracking", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("a view through a per-recipient share link attributes to that exact contact's timeline, never the other's", async () => {
    tenantId = await createTestTenant();

    const { docId, contactAId, contactBId, tenantSlug } = await withTenant(tenantId, async (db) => {
      const doc = await createSalesDocument(db, { tenantId, title: "Pricing deck", fileUrl: "https://example.com/deck.pdf", actorId: "test" });
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const a = await createRecord(db, { tenantId, objectTypeId: contactType.id, properties: { email: "a@example.com" }, actorType: "SYSTEM", actorId: "test" });
      const b = await createRecord(db, { tenantId, objectTypeId: contactType.id, properties: { email: "b@example.com" }, actorType: "SYSTEM", actorId: "test" });
      const tenant = await db.tenant.findUniqueOrThrow({ where: { id: tenantId } });
      return { docId: doc.id, contactAId: a.id, contactBId: b.id, tenantSlug: tenant.slug };
    });

    const shareForA = await withTenant(tenantId, (db) => createDocumentShare(db, { tenantId, documentId: docId, recordId: contactAId, createdBy: "test" }));
    expect(shareForA.shareUrl).toContain(`/public/documents/${tenantSlug}/share/${shareForA.token}`);

    // Resolve + record a view exactly the way the public route does.
    const resolved = await getPublicDocumentShare(tenantSlug, shareForA.token);
    expect(resolved?.doc.id).toBe(docId);
    await withTenant(tenantId, (db) =>
      recordDocumentView(db, { tenantId, documentId: docId, shareId: resolved!.share.id, referrer: "https://gmail.com" }),
    );

    await withTenant(tenantId, async (db) => {
      const timelineA = await getRecordTimeline(db, tenantId, contactAId);
      expect(timelineA.filter((e) => e.kind === "document_view")).toHaveLength(1);
      expect(timelineA.find((e) => e.kind === "document_view")?.summary).toContain("Pricing deck");

      // B was never shared with - their timeline must show nothing.
      const timelineB = await getRecordTimeline(db, tenantId, contactBId);
      expect(timelineB.filter((e) => e.kind === "document_view")).toHaveLength(0);
    });
  });

  it("listDocumentShares reports per-contact view counts and last-viewed time", async () => {
    tenantId = await createTestTenant();

    const { docId, contactId, tenantSlug } = await withTenant(tenantId, async (db) => {
      const doc = await createSalesDocument(db, { tenantId, title: "Proposal", fileUrl: "https://example.com/p.pdf", actorId: "test" });
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const contact = await createRecord(db, { tenantId, objectTypeId: contactType.id, properties: { email: "c@example.com" }, actorType: "SYSTEM", actorId: "test" });
      const tenant = await db.tenant.findUniqueOrThrow({ where: { id: tenantId } });
      return { docId: doc.id, contactId: contact.id, tenantSlug: tenant.slug };
    });

    const share = await withTenant(tenantId, (db) => createDocumentShare(db, { tenantId, documentId: docId, recordId: contactId, createdBy: "test" }));

    await withTenant(tenantId, async (db) => {
      await recordDocumentView(db, { tenantId, documentId: docId, shareId: share.id });
      await recordDocumentView(db, { tenantId, documentId: docId, shareId: share.id });

      const shares = await listDocumentShares(db, tenantId, docId);
      expect(shares).toHaveLength(1);
      expect(shares[0].recordId).toBe(contactId);
      expect(shares[0].viewCount).toBe(2);
      expect(shares[0].lastViewedAt).not.toBeNull();
    });

    void tenantSlug;
  });

  it("the original generic shareable link's views stay anonymous - no shareId, no timeline attribution", async () => {
    tenantId = await createTestTenant();

    const { docId, contactId } = await withTenant(tenantId, async (db) => {
      const doc = await createSalesDocument(db, { tenantId, title: "One-pager", fileUrl: "https://example.com/one.pdf", actorId: "test" });
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const contact = await createRecord(db, { tenantId, objectTypeId: contactType.id, properties: { email: "d@example.com" }, actorType: "SYSTEM", actorId: "test" });
      return { docId: doc.id, contactId: contact.id };
    });

    await withTenant(tenantId, (db) => recordDocumentView(db, { tenantId, documentId: docId }));

    await withTenant(tenantId, async (db) => {
      const timeline = await getRecordTimeline(db, tenantId, contactId);
      expect(timeline.filter((e) => e.kind === "document_view")).toHaveLength(0);
    });
  });
});
