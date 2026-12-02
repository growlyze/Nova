import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { getRecordTimeline } from "../tracking/trackingService.js";
import { createVideo, createVideoShare, getPublicVideoShare, listVideoShares, recordVideoView } from "./videosService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("per-recipient video share tracking", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("a view through a per-recipient share link attributes to that contact's timeline; the generic link stays anonymous", async () => {
    tenantId = await createTestTenant();

    const { videoId, contactId, tenantSlug } = await withTenant(tenantId, async (db) => {
      const video = await createVideo(db, { tenantId, title: "Product demo", embedUrl: "https://example.com/demo.mp4", actorId: "test" });
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const contact = await createRecord(db, { tenantId, objectTypeId: contactType.id, properties: { email: "watcher@example.com" }, actorType: "SYSTEM", actorId: "test" });
      const tenant = await db.tenant.findUniqueOrThrow({ where: { id: tenantId } });
      return { videoId: video.id, contactId: contact.id, tenantSlug: tenant.slug };
    });

    const share = await withTenant(tenantId, (db) => createVideoShare(db, { tenantId, videoId, recordId: contactId, createdBy: "test" }));
    const resolved = await getPublicVideoShare(tenantSlug, share.token);
    expect(resolved?.video.id).toBe(videoId);

    await withTenant(tenantId, (db) => recordVideoView(db, { tenantId, videoId, shareId: resolved!.share.id }));
    // A generic, un-shared view on the same video - must never attribute anywhere.
    await withTenant(tenantId, (db) => recordVideoView(db, { tenantId, videoId }));

    await withTenant(tenantId, async (db) => {
      const timeline = await getRecordTimeline(db, tenantId, contactId);
      expect(timeline.filter((e) => e.kind === "video_view")).toHaveLength(1);
      expect(timeline.find((e) => e.kind === "video_view")?.summary).toContain("Product demo");

      const shares = await listVideoShares(db, tenantId, videoId);
      expect(shares[0].viewCount).toBe(1); // only the shared view, not the anonymous one
    });
  });
});
