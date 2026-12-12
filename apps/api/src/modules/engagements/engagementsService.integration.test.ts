import { afterEach, describe, expect, it, vi } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { getRecordTimeline } from "../tracking/trackingService.js";
import { listAssociationsForRecord } from "../associations/associationsService.js";
import { logEngagement } from "./engagementsService.js";
import { listNotifications } from "../notifications/notificationsService.js";

// Mocked so the meeting-sync tests below don't depend on a real connected
// Google Calendar - same pattern as bookingPagesService.test.ts.
// CalendarNotConnectedError is re-exported from the REAL module so
// `instanceof` checks inside engagementsService.ts (which imports the same
// class from the same mocked module) still work.
vi.mock("../calendar/calendarService.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../calendar/calendarService.js")>();
  return { ...actual, createEvent: vi.fn() };
});

const { createEvent, CalendarNotConnectedError } = await import("../calendar/calendarService.js");
const createEventMock = vi.mocked(createEvent);

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("manual engagement logging", () => {
  let tenantId: string;

  afterEach(async () => {
    createEventMock.mockReset();
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  async function createContact(db: Parameters<typeof createRecord>[0]) {
    const contactType = await getObjectTypeByName(db, tenantId, "contact");
    return createRecord(db, {
      tenantId,
      objectTypeId: contactType.id,
      properties: { first_name: "Jane", last_name: "Doe" },
      primaryLabel: "Jane Doe",
      actorType: "USER",
      actorId: "u1",
    });
  }

  it("logs a note and shows its body in the record's timeline", async () => {
    tenantId = await createTestTenant();
    const timeline = await withTenant(tenantId, async (db) => {
      const contact = await createContact(db);
      await logEngagement(db, {
        tenantId,
        objectType: "contact",
        recordId: contact.id,
        actorType: "USER",
        actorId: "u1",
        input: { type: "note", body: "Called to follow up, very interested." },
      });
      return getRecordTimeline(db, tenantId, contact.id);
    });

    const note = timeline.find((e) => e.kind === "note");
    expect(note).toBeDefined();
    expect(note!.summary).toContain("Called to follow up");
  });

  it("truncates a long note's summary", async () => {
    tenantId = await createTestTenant();
    const longBody = "x".repeat(200);
    const timeline = await withTenant(tenantId, async (db) => {
      const contact = await createContact(db);
      await logEngagement(db, {
        tenantId,
        objectType: "contact",
        recordId: contact.id,
        actorType: "USER",
        actorId: "u1",
        input: { type: "note", body: longBody },
      });
      return getRecordTimeline(db, tenantId, contact.id);
    });

    const note = timeline.find((e) => e.kind === "note");
    expect(note!.summary.length).toBeLessThan(longBody.length);
    expect(note!.summary.endsWith("…")).toBe(true);
  });

  it("logs a manual call with direction, duration, and notes", async () => {
    tenantId = await createTestTenant();
    const timeline = await withTenant(tenantId, async (db) => {
      const contact = await createContact(db);
      await logEngagement(db, {
        tenantId,
        objectType: "contact",
        recordId: contact.id,
        actorType: "USER",
        actorId: "u1",
        input: { type: "call", direction: "OUTBOUND", durationSeconds: 300, notes: "Discussed pricing" },
      });
      return getRecordTimeline(db, tenantId, contact.id);
    });

    const call = timeline.find((e) => e.kind === "call");
    expect(call).toBeDefined();
    expect(call!.summary).toContain("Outbound call");
    expect(call!.summary).toContain("300s");
    expect(call!.summary).toContain("Discussed pricing");
  });

  it("logs a manual call's outcome (added 2026-12-09, see docs/ARCHITECTURE.md -> \"Call-outcome picklist\")", async () => {
    tenantId = await createTestTenant();
    const callId = await withTenant(tenantId, async (db) => {
      const contact = await createContact(db);
      const call = await logEngagement(db, {
        tenantId,
        objectType: "contact",
        recordId: contact.id,
        actorType: "USER",
        actorId: "u1",
        input: { type: "call", direction: "OUTBOUND", outcome: "left_voicemail" },
      });
      return call.id;
    });

    const stored = await withTenant(tenantId, (db) => db.callActivity.findUniqueOrThrow({ where: { id: callId } }));
    expect(stored.outcome).toBe("left_voicemail");
  });

  it("logs a task, associates it with the origin record, and shows it in the origin's timeline", async () => {
    tenantId = await createTestTenant();
    const { contactId, taskId } = await withTenant(tenantId, async (db) => {
      const contact = await createContact(db);
      const created = await logEngagement(db, {
        tenantId,
        objectType: "contact",
        recordId: contact.id,
        actorType: "USER",
        actorId: "u1",
        input: { type: "task", subject: "Follow up next week", dueDate: "2026-12-12" },
      });
      return { contactId: contact.id, taskId: created.id };
    });

    const [timeline, associations] = await withTenant(tenantId, (db) =>
      Promise.all([getRecordTimeline(db, tenantId, contactId), listAssociationsForRecord(db, tenantId, contactId)]),
    );

    const taskEntry = timeline.find((e) => e.kind === "task");
    expect(taskEntry).toBeDefined();
    expect(taskEntry!.summary).toContain("Follow up next week");

    const association = associations.find((a) => a.toRecordId === taskId || a.fromRecordId === taskId);
    expect(association).toBeDefined();
    expect(association!.label).toBe("Task");
  });

  it("logs a meeting, associates it with the origin record, and shows it in the origin's timeline", async () => {
    tenantId = await createTestTenant();
    const { contactId } = await withTenant(tenantId, async (db) => {
      const contact = await createContact(db);
      await logEngagement(db, {
        tenantId,
        objectType: "contact",
        recordId: contact.id,
        actorType: "USER",
        actorId: "u1",
        input: { type: "meeting", title: "Intro call", startTime: "2026-12-10T15:00:00.000Z" },
      });
      return { contactId: contact.id };
    });

    const timeline = await withTenant(tenantId, (db) => getRecordTimeline(db, tenantId, contactId));
    const meetingEntry = timeline.find((e) => e.kind === "meeting");
    expect(meetingEntry).toBeDefined();
    expect(meetingEntry!.summary).toContain("Intro call");
  });

  it("defaults a logged meeting's end_time to 30 minutes after start when no duration is given", async () => {
    tenantId = await createTestTenant();
    createEventMock.mockRejectedValue(new CalendarNotConnectedError("not connected"));
    const meetingId = await withTenant(tenantId, async (db) => {
      const contact = await createContact(db);
      const meeting = await logEngagement(db, {
        tenantId,
        objectType: "contact",
        recordId: contact.id,
        actorType: "USER",
        actorId: "u1",
        input: { type: "meeting", title: "Intro call", startTime: "2026-12-10T15:00:00.000Z" },
      });
      return meeting.id;
    });

    const stored = await withTenant(tenantId, (db) => db.crmRecord.findUniqueOrThrow({ where: { id: meetingId } }));
    expect((stored.properties as Record<string, unknown>).end_time).toBe("2026-12-10T15:30:00.000Z");
  });

  it("honors an explicit durationMinutes for the logged meeting's end_time", async () => {
    tenantId = await createTestTenant();
    createEventMock.mockRejectedValue(new CalendarNotConnectedError("not connected"));
    const meetingId = await withTenant(tenantId, async (db) => {
      const contact = await createContact(db);
      const meeting = await logEngagement(db, {
        tenantId,
        objectType: "contact",
        recordId: contact.id,
        actorType: "USER",
        actorId: "u1",
        input: { type: "meeting", title: "Intro call", startTime: "2026-12-10T15:00:00.000Z", durationMinutes: 60 },
      });
      return meeting.id;
    });

    const stored = await withTenant(tenantId, (db) => db.crmRecord.findUniqueOrThrow({ where: { id: meetingId } }));
    expect((stored.properties as Record<string, unknown>).end_time).toBe("2026-12-10T16:00:00.000Z");
  });

  it("syncs a logged meeting to the actor's Google Calendar and stores the event link, inviting the origin contact", async () => {
    tenantId = await createTestTenant();
    createEventMock.mockResolvedValue({
      id: "evt1",
      summary: "Intro call",
      start: "2026-12-10T15:00:00.000Z",
      end: "2026-12-10T15:30:00.000Z",
      htmlLink: "https://calendar.example/event1",
    });

    const { meetingId } = await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const contact = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane", last_name: "Doe", email: "jane@example.com" },
        primaryLabel: "Jane Doe",
        actorType: "USER",
        actorId: "u1",
      });
      const result = await logEngagement(db, {
        tenantId,
        objectType: "contact",
        recordId: contact.id,
        actorType: "USER",
        actorId: "host-user",
        input: { type: "meeting", title: "Intro call", startTime: "2026-12-10T15:00:00.000Z" },
      });
      return { meetingId: (result as { id: string }).id, result };
    });

    expect(createEventMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ userId: "host-user", summary: "Intro call", attendeeEmails: ["jane@example.com"] }),
    );

    const stored = await withTenant(tenantId, (db) => db.crmRecord.findUniqueOrThrow({ where: { id: meetingId } }));
    expect((stored.properties as Record<string, unknown>).location_url).toBe("https://calendar.example/event1");
  });

  it("doesn't fail the meeting when the actor's calendar isn't connected", async () => {
    tenantId = await createTestTenant();
    createEventMock.mockRejectedValue(new CalendarNotConnectedError("not connected"));

    const result = await withTenant(tenantId, async (db) => {
      const contact = await createContact(db);
      return logEngagement(db, {
        tenantId,
        objectType: "contact",
        recordId: contact.id,
        actorType: "USER",
        actorId: "u1",
        input: { type: "meeting", title: "Intro call", startTime: "2026-12-10T15:00:00.000Z" },
      });
    });

    expect((result as { calendarSync?: { synced: boolean; reason?: string } }).calendarSync).toEqual({
      synced: false,
      reason: "not_connected",
    });
    const stored = await withTenant(tenantId, (db) =>
      db.crmRecord.findUniqueOrThrow({ where: { id: (result as { id: string }).id } }),
    );
    expect((stored.properties as Record<string, unknown>).location_url).toBeUndefined();
  });

  it("skips calendar sync entirely for a non-USER actor (e.g. the AI assistant)", async () => {
    tenantId = await createTestTenant();
    const result = await withTenant(tenantId, async (db) => {
      const contact = await createContact(db);
      return logEngagement(db, {
        tenantId,
        objectType: "contact",
        recordId: contact.id,
        actorType: "AI",
        actorId: "assistant",
        input: { type: "meeting", title: "Intro call", startTime: "2026-12-10T15:00:00.000Z" },
      });
    });

    expect(createEventMock).not.toHaveBeenCalled();
    expect((result as { calendarSync?: { synced: boolean; reason?: string } }).calendarSync).toEqual({
      synced: false,
      reason: "not_applicable",
    });
  });

  it("notifies a teammate @mentioned by their full name in a note", async () => {
    tenantId = await createTestTenant();
    const { mentionedId } = await withTenant(tenantId, async (db) => {
      const mentioned = await db.user.create({
        data: { tenantId, email: "jane.rep@example.com", name: "Jane Rep", role: "member", passwordHash: "x" },
      });
      const contact = await createContact(db);
      await logEngagement(db, {
        tenantId,
        objectType: "contact",
        recordId: contact.id,
        actorType: "USER",
        actorId: "u1",
        input: { type: "note", body: "Looping in @Jane Rep on this one." },
      });
      return { mentionedId: mentioned.id };
    });

    const notifications = await withTenant(tenantId, (db) => listNotifications(db, { tenantId, userId: mentionedId }));
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({ type: "note_mention" });
  });

  it("does not notify the note's own author, even if they @mention themselves", async () => {
    tenantId = await createTestTenant();
    const { authorId } = await withTenant(tenantId, async (db) => {
      const author = await db.user.create({
        data: { tenantId, email: "self@example.com", name: "Self Author", role: "member", passwordHash: "x" },
      });
      const contact = await createContact(db);
      await logEngagement(db, {
        tenantId,
        objectType: "contact",
        recordId: contact.id,
        actorType: "USER",
        actorId: author.id,
        input: { type: "note", body: "@Self Author noting this for the record." },
      });
      return { authorId: author.id };
    });

    const notifications = await withTenant(tenantId, (db) => listNotifications(db, { tenantId, userId: authorId }));
    expect(notifications).toHaveLength(0);
  });

  it("does not notify anyone when the note body mentions no one", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      await db.user.create({ data: { tenantId, email: "bystander@example.com", name: "Bystander", role: "member", passwordHash: "x" } });
      const contact = await createContact(db);
      await logEngagement(db, {
        tenantId,
        objectType: "contact",
        recordId: contact.id,
        actorType: "USER",
        actorId: "u1",
        input: { type: "note", body: "Just a plain note, no mentions here." },
      });
    });

    const allNotifications = await withTenant(tenantId, (db) => db.notification.findMany({ where: { tenantId } }));
    expect(allNotifications).toHaveLength(0);
  });
});
