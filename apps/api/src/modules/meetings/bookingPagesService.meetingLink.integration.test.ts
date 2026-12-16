import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { createBookingPage, renderMeetingLinks } from "./bookingPagesService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("renderMeetingLinks", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("leaves the body untouched when there's no meeting_link tag", async () => {
    tenantId = await createTestTenant();
    const result = await withTenant(tenantId, (db) =>
      renderMeetingLinks(db, "Hi {{first_name}}, let's talk.", { tenantId, senderUserId: null }),
    );
    expect(result).toBe("Hi {{first_name}}, let's talk.");
  });

  it("resolves a bare {{meeting_link}} to the sender's own oldest booking page", async () => {
    tenantId = await createTestTenant();
    const { userId, pageId } = await withTenant(tenantId, async (db) => {
      const user = await db.user.create({ data: { tenantId, email: "rep@example.com", name: "Rep", role: "member", passwordHash: "x" } });
      const page = await createBookingPage(db, { tenantId, userId: user.id, name: "Rep's calendar" });
      return { userId: user.id, pageId: page.id };
    });

    const result = await withTenant(tenantId, (db) =>
      renderMeetingLinks(db, "Grab time here: {{meeting_link}}", { tenantId, senderUserId: userId }),
    );
    expect(result).toContain(`/book/`);
    expect(result).toContain(pageId);
    expect(result).not.toContain("{{meeting_link}}");
  });

  it("resolves a specific {{meeting_link:<id>}} to that exact page, even if it's not the sender's own", async () => {
    tenantId = await createTestTenant();
    const { senderId, colleaguePageId } = await withTenant(tenantId, async (db) => {
      const sender = await db.user.create({ data: { tenantId, email: "sender@example.com", name: "Sender", role: "member", passwordHash: "x" } });
      const colleague = await db.user.create({ data: { tenantId, email: "colleague@example.com", name: "Colleague", role: "member", passwordHash: "x" } });
      const colleaguePage = await createBookingPage(db, { tenantId, userId: colleague.id, name: "Colleague's calendar" });
      return { senderId: sender.id, colleaguePageId: colleaguePage.id };
    });

    const result = await withTenant(tenantId, (db) =>
      renderMeetingLinks(db, `Book with my colleague: {{meeting_link:${colleaguePageId}}}`, { tenantId, senderUserId: senderId }),
    );
    expect(result).toContain(colleaguePageId);
  });

  it("leaves an unresolved tag as-is when the sender has no booking pages", async () => {
    tenantId = await createTestTenant();
    const userId = await withTenant(tenantId, async (db) => {
      const user = await db.user.create({ data: { tenantId, email: "nolink@example.com", name: "No Link", role: "member", passwordHash: "x" } });
      return user.id;
    });

    const result = await withTenant(tenantId, (db) =>
      renderMeetingLinks(db, "Grab time here: {{meeting_link}}", { tenantId, senderUserId: userId }),
    );
    expect(result).toBe("Grab time here: {{meeting_link}}");
  });

  it("leaves an unresolved tag as-is when the specific id doesn't exist in this tenant", async () => {
    tenantId = await createTestTenant();
    const result = await withTenant(tenantId, (db) =>
      renderMeetingLinks(db, "Book here: {{meeting_link:does-not-exist}}", { tenantId, senderUserId: null }),
    );
    expect(result).toBe("Book here: {{meeting_link:does-not-exist}}");
  });
});
