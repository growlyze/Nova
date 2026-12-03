import { afterEach, describe, expect, it, vi } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { pickRotationHost } from "./bookingPagesService.js";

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
const { bookSlot, createBookingPage } = await import("./bookingPagesService.js");

const checkAvailabilityMock = vi.mocked(checkAvailability);
const createEventMock = vi.mocked(createEvent);

const dbAvailable = await isDbAvailable();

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
});
