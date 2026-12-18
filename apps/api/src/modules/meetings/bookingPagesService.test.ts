import { afterEach, describe, expect, it, vi } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { ValidationError } from "../records/recordsService.js";
import { computeAvailableSlots, pickRotationHost } from "./bookingPagesService.js";

describe("computeAvailableSlots - buffer time & minimum notice", () => {
  // A Monday so weekend-skipping doesn't interfere with the assertions below.
  const MONDAY_9AM_UTC = new Date("2027-01-04T09:00:00.000Z");

  it("with no buffer/notice configured, a slot right next to a busy interval is still offered (unchanged default behavior)", () => {
    const slots = computeAvailableSlots({
      now: MONDAY_9AM_UTC,
      durationMinutes: 30,
      hostTimezone: "UTC",
      busyIntervals: [{ start: Date.parse("2027-01-04T09:30:00.000Z"), end: Date.parse("2027-01-04T10:00:00.000Z") }],
    });
    expect(slots.some((s) => s.startISO === "2027-01-04T09:00:00.000Z")).toBe(true);
    expect(slots.some((s) => s.startISO === "2027-01-04T10:00:00.000Z")).toBe(true);
  });

  it("bufferBeforeMinutes/bufferAfterMinutes excludes slots that would land too close to a busy interval", () => {
    const slots = computeAvailableSlots({
      now: MONDAY_9AM_UTC,
      durationMinutes: 30,
      hostTimezone: "UTC",
      busyIntervals: [{ start: Date.parse("2027-01-04T09:30:00.000Z"), end: Date.parse("2027-01-04T10:00:00.000Z") }],
      bufferBeforeMinutes: 30,
      bufferAfterMinutes: 30,
    });
    // 09:00-09:30 ends right where the busy interval starts - excluded once
    // a 30-minute "after" buffer pads the busy interval's own start earlier.
    expect(slots.some((s) => s.startISO === "2027-01-04T09:00:00.000Z")).toBe(false);
    // 10:00-10:30 starts right where the busy interval ends - excluded once
    // a 30-minute "before" buffer pads the busy interval's own end later.
    expect(slots.some((s) => s.startISO === "2027-01-04T10:00:00.000Z")).toBe(false);
    // 10:30-11:00 is far enough clear of the buffered interval to remain offered.
    expect(slots.some((s) => s.startISO === "2027-01-04T10:30:00.000Z")).toBe(true);
  });

  it("minimumNoticeHours pushes the earliest offered slot forward from now", () => {
    const slots = computeAvailableSlots({
      now: MONDAY_9AM_UTC,
      durationMinutes: 30,
      hostTimezone: "UTC",
      busyIntervals: [],
      minimumNoticeHours: 2,
    });
    expect(slots.some((s) => s.startISO === "2027-01-04T09:00:00.000Z")).toBe(false);
    expect(slots.some((s) => s.startISO === "2027-01-04T09:30:00.000Z")).toBe(false);
    expect(slots.some((s) => s.startISO === "2027-01-04T11:00:00.000Z")).toBe(true);
  });
});

describe("pickRotationHost", () => {
  it("picks the available candidate with the lowest load", () => {
    const picked = pickRotationHost({
      candidates: ["a", "b", "c"],
      availability: { a: true, b: true, c: true },
      loadCounts: { a: 5, b: 2, c: 9 },
    });
    expect(picked).toBe("b");
  });

  it("skips unavailable candidates even if they have less load", () => {
    const picked = pickRotationHost({
      candidates: ["a", "b"],
      availability: { a: false, b: true },
      loadCounts: { a: 0, b: 10 },
    });
    expect(picked).toBe("b");
  });

  it("returns null when nobody is available", () => {
    const picked = pickRotationHost({
      candidates: ["a", "b"],
      availability: { a: false, b: false },
      loadCounts: {},
    });
    expect(picked).toBeNull();
  });

  it("breaks ties by original candidate order", () => {
    const picked = pickRotationHost({
      candidates: ["a", "b"],
      availability: { a: true, b: true },
      loadCounts: { a: 3, b: 3 },
    });
    expect(picked).toBe("a");
  });

  it("treats a missing load count as zero", () => {
    const picked = pickRotationHost({
      candidates: ["a", "b"],
      availability: { a: true, b: true },
      loadCounts: { a: 3 },
    });
    expect(picked).toBe("b");
  });
});

// Mocked so these tests don't depend on a real connected Google Calendar -
// checkAvailability/createEvent are the only two calendarService functions
// bookingPagesService.ts calls. CalendarNotConnectedError is re-exported
// from the REAL module so `instanceof` checks inside bookingPagesService.ts
// (which import the same class from the same mocked module) still work.
vi.mock("../calendar/calendarService.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../calendar/calendarService.js")>();
  return {
    ...actual,
    checkAvailability: vi.fn(),
    createEvent: vi.fn(),
  };
});

const { checkAvailability, createEvent, CalendarNotConnectedError } = await import("../calendar/calendarService.js");
const { bookSlot, createBookingPage, getAvailableSlots } = await import("./bookingPagesService.js");

const checkAvailabilityMock = vi.mocked(checkAvailability);
const createEventMock = vi.mocked(createEvent);

const dbAvailable = await isDbAvailable();

describe("getAvailableSlots - group meeting intersection (requireAllHostsFree, added 2026-12-18)", () => {
  afterEach(() => {
    checkAvailabilityMock.mockReset();
  });

  it("only offers a slot when every host is free for it, not just one", async () => {
    const hostA = "host-a";
    const hostB = "host-b";
    checkAvailabilityMock.mockImplementation(async (_db, params: { userId: string }) => {
      if (params.userId === hostA) return { isFree: true, busy: [] };
      // hostB is busy for the whole window except nothing - so no slot should ever qualify.
      return { isFree: true, busy: [{ start: "2027-01-04T10:00:00.000Z", end: "2027-01-04T10:30:00.000Z" }] };
    });

    const slots = await getAvailableSlots(undefined as never, {
      tenantId: "t1",
      hostUserIds: [hostA, hostB],
      durationMinutes: 30,
      requireAllHostsFree: true,
    });

    expect(slots.some((s) => s.startISO === "2027-01-04T10:00:00.000Z")).toBe(false);
  });

  it("rotation mode (requireAllHostsFree unset) still offers a slot when only one host is free", async () => {
    const hostA = "host-a";
    const hostB = "host-b";
    checkAvailabilityMock.mockImplementation(async (_db, params: { userId: string }) => {
      if (params.userId === hostA) return { isFree: true, busy: [] };
      throw new CalendarNotConnectedError("not connected");
    });

    const slots = await getAvailableSlots(undefined as never, {
      tenantId: "t1",
      hostUserIds: [hostA, hostB],
      durationMinutes: 30,
    });

    expect(slots.length).toBeGreaterThan(0);
  });

  it("immediately throws CalendarNotConnectedError the moment one host is disconnected, instead of tolerating it", async () => {
    const hostA = "host-a";
    const hostB = "host-b";
    checkAvailabilityMock.mockImplementation(async (_db, params: { userId: string }) => {
      if (params.userId === hostA) return { isFree: true, busy: [] };
      throw new CalendarNotConnectedError("not connected");
    });

    await expect(
      getAvailableSlots(undefined as never, {
        tenantId: "t1",
        hostUserIds: [hostA, hostB],
        durationMinutes: 30,
        requireAllHostsFree: true,
      }),
    ).rejects.toThrow(CalendarNotConnectedError);
  });
});

describe.skipIf(!dbAvailable)("bookSlot - round-robin meeting assignment", () => {
  let tenantId: string;

  afterEach(async () => {
    checkAvailabilityMock.mockReset();
    createEventMock.mockReset();
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("single-host pages keep booking the page owner (regression)", async () => {
    tenantId = await createTestTenant();
    const hostId = "user-owner";

    checkAvailabilityMock.mockResolvedValue({ isFree: true, busy: [] });
    createEventMock.mockResolvedValue({ htmlLink: "https://calendar.example/event" } as never);

    const page = await withTenant(tenantId, (db) => createBookingPage(db, { tenantId, userId: hostId, name: "30-min intro" }));

    const { meetingId } = await bookSlot({
      tenantId,
      pageId: page.id,
      startISO: "2027-01-04T10:00:00.000Z",
      visitorName: "Visitor One",
      visitorEmail: "visitor1@example.com",
    });

    expect(checkAvailabilityMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ userId: hostId }));
    expect(createEventMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ userId: hostId }));

    const meeting = await withTenant(tenantId, (db) => db.crmRecord.findUniqueOrThrow({ where: { id: meetingId } }));
    const properties = meeting.properties as Record<string, unknown>;
    expect(properties.host_user_id).toBe(hostId);
    expect(properties.booking_page_id).toBe(page.id);
  });

  it("distributes rotation bookings to the least-loaded available host", async () => {
    tenantId = await createTestTenant();
    const hostA = "user-a";
    const hostB = "user-b";

    checkAvailabilityMock.mockResolvedValue({ isFree: true, busy: [] });
    createEventMock.mockResolvedValue({ htmlLink: "https://calendar.example/event" } as never);

    const page = await withTenant(tenantId, (db) =>
      createBookingPage(db, { tenantId, userId: "owner", name: "Team call", rotationUserIds: [hostA, hostB] }),
    );

    const first = await bookSlot({
      tenantId,
      pageId: page.id,
      startISO: "2027-01-04T10:00:00.000Z",
      visitorName: "Visitor A",
      visitorEmail: "a@example.com",
    });
    const second = await bookSlot({
      tenantId,
      pageId: page.id,
      startISO: "2027-01-04T11:00:00.000Z",
      visitorName: "Visitor B",
      visitorEmail: "b@example.com",
    });
    const third = await bookSlot({
      tenantId,
      pageId: page.id,
      startISO: "2027-01-04T12:00:00.000Z",
      visitorName: "Visitor C",
      visitorEmail: "c@example.com",
    });

    const readHost = async (id: string) => {
      const meeting = await withTenant(tenantId, (db) => db.crmRecord.findUniqueOrThrow({ where: { id } }));
      return (meeting.properties as Record<string, unknown>).host_user_id;
    };

    const hosts = await Promise.all([readHost(first.meetingId), readHost(second.meetingId), readHost(third.meetingId)]);
    // Both start at 0 load - hostA wins the tie (original order), then
    // hostB has the lowest load (0 vs 1), then it's tied again at 1-1.
    expect(hosts).toEqual([hostA, hostB, hostA]);
  });

  it("skips a rotation host with no connected calendar instead of failing the booking", async () => {
    tenantId = await createTestTenant();
    const hostA = "user-not-connected";
    const hostB = "user-connected";

    checkAvailabilityMock.mockImplementation(async (_db, params: { userId: string }) => {
      if (params.userId === hostA) throw new CalendarNotConnectedError("not connected");
      return { isFree: true, busy: [] };
    });
    createEventMock.mockResolvedValue({ htmlLink: "https://calendar.example/event" } as never);

    const page = await withTenant(tenantId, (db) =>
      createBookingPage(db, { tenantId, userId: "owner", name: "Team call", rotationUserIds: [hostA, hostB] }),
    );

    const { meetingId } = await bookSlot({
      tenantId,
      pageId: page.id,
      startISO: "2027-01-04T10:00:00.000Z",
      visitorName: "Visitor",
      visitorEmail: "visitor@example.com",
    });

    const meeting = await withTenant(tenantId, (db) => db.crmRecord.findUniqueOrThrow({ where: { id: meetingId } }));
    expect((meeting.properties as Record<string, unknown>).host_user_id).toBe(hostB);
    expect(createEventMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ userId: hostB }));
  });

  it("throws SlotUnavailableError when every rotation host is busy or unconnected", async () => {
    tenantId = await createTestTenant();
    const hostA = "user-busy";
    const hostB = "user-unconnected";

    checkAvailabilityMock.mockImplementation(async (_db, params: { userId: string }) => {
      if (params.userId === hostB) throw new CalendarNotConnectedError("not connected");
      return { isFree: false, busy: [{ start: "2027-01-04T10:00:00.000Z", end: "2027-01-04T10:30:00.000Z" }] };
    });

    const page = await withTenant(tenantId, (db) =>
      createBookingPage(db, { tenantId, userId: "owner", name: "Team call", rotationUserIds: [hostA, hostB] }),
    );

    await expect(
      bookSlot({
        tenantId,
        pageId: page.id,
        startISO: "2027-01-04T10:00:00.000Z",
        visitorName: "Visitor",
        visitorEmail: "visitor@example.com",
      }),
    ).rejects.toThrow("That time is no longer available");
  });

  it("rejects a booking that no longer meets the page's minimum notice", async () => {
    tenantId = await createTestTenant();
    checkAvailabilityMock.mockResolvedValue({ isFree: true, busy: [] });

    const page = await withTenant(tenantId, (db) =>
      createBookingPage(db, { tenantId, userId: "owner", name: "30-min intro", minimumNoticeHours: 24 }),
    );

    await expect(
      bookSlot({
        tenantId,
        pageId: page.id,
        startISO: new Date(Date.now() + 3600_000).toISOString(), // 1 hour out, notice requires 24
        visitorName: "Visitor",
        visitorEmail: "visitor@example.com",
      }),
    ).rejects.toThrow("minimum notice");
    expect(checkAvailabilityMock).not.toHaveBeenCalled();
  });

  it("pads the final availability re-check by the page's configured buffer", async () => {
    tenantId = await createTestTenant();
    checkAvailabilityMock.mockResolvedValue({ isFree: true, busy: [] });
    createEventMock.mockResolvedValue({ htmlLink: "https://calendar.example/event" } as never);

    const page = await withTenant(tenantId, (db) =>
      createBookingPage(db, { tenantId, userId: "owner", name: "30-min intro", bufferBeforeMinutes: 15, bufferAfterMinutes: 10 }),
    );

    await bookSlot({
      tenantId,
      pageId: page.id,
      startISO: "2027-01-04T10:00:00.000Z",
      visitorName: "Visitor",
      visitorEmail: "visitor@example.com",
    });

    expect(checkAvailabilityMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ startISO: "2027-01-04T09:45:00.000Z", endISO: "2027-01-04T10:40:00.000Z" }),
    );
  });

  it("createBookingPage rejects a group meeting with fewer than 2 hosts", async () => {
    tenantId = await createTestTenant();
    await expect(
      withTenant(tenantId, (db) =>
        createBookingPage(db, { tenantId, userId: "owner", name: "Group demo", rotationUserIds: ["only-one"], isGroupMeeting: true }),
      ),
    ).rejects.toThrow(ValidationError);
  });

  it("group meeting pages require every host to be free, and invite them all", async () => {
    tenantId = await createTestTenant();
    const hostA = "group-host-a";
    checkAvailabilityMock.mockResolvedValue({ isFree: true, busy: [] });
    createEventMock.mockResolvedValue({ htmlLink: "https://calendar.example/event" } as never);
    const hostBUser = await withTenant(tenantId, (db) =>
      db.user.create({ data: { tenantId, email: "hostb@example.com", name: "Host B", role: "member" } }),
    );
    const hostB = hostBUser.id;

    const page = await withTenant(tenantId, (db) =>
      createBookingPage(db, { tenantId, userId: hostA, name: "Group demo", rotationUserIds: [hostA, hostB], isGroupMeeting: true }),
    );

    const { meetingId } = await bookSlot({
      tenantId,
      pageId: page.id,
      startISO: "2027-01-04T10:00:00.000Z",
      visitorName: "Visitor",
      visitorEmail: "visitor@example.com",
    });

    expect(checkAvailabilityMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ userId: hostA }));
    expect(checkAvailabilityMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ userId: hostB }));

    const meeting = await withTenant(tenantId, (db) => db.crmRecord.findUniqueOrThrow({ where: { id: meetingId } }));
    const properties = meeting.properties as Record<string, unknown>;
    expect(properties.host_user_id).toBe(hostA);
    expect(JSON.parse(properties.attendee_user_ids as string)).toEqual([hostA, hostB]);

    expect(createEventMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ userId: hostA, attendeeEmails: ["visitor@example.com", "hostb@example.com"] }),
    );
  });

  it("group meeting booking fails if even one host is busy", async () => {
    tenantId = await createTestTenant();
    const hostA = "group-host-busy-a";
    const hostBUser = await withTenant(tenantId, (db) =>
      db.user.create({ data: { tenantId, email: "hostbusy@example.com", name: "Host B", role: "member" } }),
    );
    const hostB = hostBUser.id;
    checkAvailabilityMock.mockImplementation(async (_db, params: { userId: string }) => {
      if (params.userId === hostB) return { isFree: false, busy: [{ start: "2027-01-04T10:00:00.000Z", end: "2027-01-04T10:30:00.000Z" }] };
      return { isFree: true, busy: [] };
    });

    const page = await withTenant(tenantId, (db) =>
      createBookingPage(db, { tenantId, userId: hostA, name: "Group demo", rotationUserIds: [hostA, hostB], isGroupMeeting: true }),
    );

    await expect(
      bookSlot({
        tenantId,
        pageId: page.id,
        startISO: "2027-01-04T10:00:00.000Z",
        visitorName: "Visitor",
        visitorEmail: "visitor@example.com",
      }),
    ).rejects.toThrow("no longer available for every host");
  });
});
