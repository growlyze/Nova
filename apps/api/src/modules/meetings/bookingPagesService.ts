import { prisma, withTenant, type TenantDb } from "@nova/db";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { createAssociation } from "../associations/associationsService.js";
import { hashPropertyValue } from "../properties/propertiesService.js";
import { checkAvailability, createEvent, CalendarNotConnectedError } from "../calendar/calendarService.js";
import { calendarDateInZone, isValidTimeZone, wallTimeToUtc } from "../../lib/timezoneMath.js";

export class SlotUnavailableError extends Error {}
export class InvalidTimeZoneError extends Error {}

// Business-hours window, anchored to the HOST's own `hostTimezone`
// (default "UTC" for pages created before this field existed) rather than
// a fixed UTC window - see wallTimeToUtc in lib/timezoneMath.ts for the
// wall-clock-in-a-named-zone -> UTC-instant conversion this relies on.
// The visitor-facing side (what time a given slot shows up as in the
// VISITOR's zone) is a separate, already-solved concern - see
// publicBookingPageRoutes.ts's `tz` query param.
const BUSINESS_START_MINUTES = 9 * 60;
const BUSINESS_END_MINUTES = 17 * 60;
const DAYS_AHEAD = 7;

export async function listBookingPages(db: TenantDb, tenantId: string) {
  return db.bookingPage.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" } });
}

function assertValidTimeZone(timeZone: string): void {
  if (!isValidTimeZone(timeZone)) {
    throw new InvalidTimeZoneError(`"${timeZone}" is not a recognized timezone.`);
  }
}

export async function createBookingPage(
  db: TenantDb,
  params: { tenantId: string; userId: string; name: string; durationMinutes?: number; hostTimezone?: string },
) {
  if (params.hostTimezone) assertValidTimeZone(params.hostTimezone);
  return db.bookingPage.create({
    data: {
      tenantId: params.tenantId,
      userId: params.userId,
      name: params.name,
      durationMinutes: params.durationMinutes ?? 30,
      hostTimezone: params.hostTimezone ?? "UTC",
    },
  });
}

export async function updateBookingPageTimezone(db: TenantDb, tenantId: string, pageId: string, hostTimezone: string) {
  assertValidTimeZone(hostTimezone);
  const { count } = await db.bookingPage.updateMany({ where: { id: pageId, tenantId }, data: { hostTimezone } });
  if (count === 0) throw new Error("Booking page not found");
}

export async function deleteBookingPage(db: TenantDb, tenantId: string, pageId: string) {
  await db.bookingPage.deleteMany({ where: { id: pageId, tenantId } });
}

/** Same tenant-by-slug pattern as getPublicLeadForm/publicPagesRoutes - no
 * session exists yet, so tenant scoping starts from the slug. */
export async function getPublicBookingPage(tenantSlug: string, pageId: string) {
  const tenant = await prisma.tenant.findUnique({ where: { slug: tenantSlug } });
  if (!tenant) return null;

  return withTenant(tenant.id, async (db) => {
    const page = await db.bookingPage.findFirst({ where: { id: pageId, tenantId: tenant.id } });
    if (!page) return null;
    return { page, tenantId: tenant.id };
  });
}

interface Slot {
  startISO: string;
  endISO: string;
}

function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

/** The pure, I/O-free half of slot generation - separated from
 * getAvailableSlots below so it can be unit-tested (and was, live) without
 * a real connected Google Calendar: everything that depends on an
 * external account is confined to the `busyIntervals` input. */
export function computeAvailableSlots(params: {
  now: Date;
  durationMinutes: number;
  hostTimezone: string;
  busyIntervals: { start: number; end: number }[];
}): Slot[] {
  const { now, durationMinutes, hostTimezone, busyIntervals } = params;
  const slots: Slot[] = [];
  const durationMs = durationMinutes * 60_000;

  // "Today" as a calendar date (Y/M/D) IN THE HOST'S ZONE, not UTC's -
  // near midnight these can differ by a day. Each subsequent day is plain
  // calendar-date arithmetic (Date.UTC correctly rolls over month/year
  // boundaries for an out-of-range `day`); the weekday test only needs the
  // Y/M/D triple, not a timezone interpretation of it.
  const todayInZone = calendarDateInZone(now, hostTimezone);

  for (let dayOffset = 0; dayOffset < DAYS_AHEAD; dayOffset++) {
    const dateUtc = new Date(Date.UTC(todayInZone.year, todayInZone.month0, todayInZone.day + dayOffset));
    const dayOfWeek = dateUtc.getUTCDay();
    if (dayOfWeek === 0 || dayOfWeek === 6) continue; // skip weekends

    for (let m = BUSINESS_START_MINUTES; m + params.durationMinutes <= BUSINESS_END_MINUTES; m += params.durationMinutes) {
      const slotStart = wallTimeToUtc(
        dateUtc.getUTCFullYear(),
        dateUtc.getUTCMonth(),
        dateUtc.getUTCDate(),
        Math.floor(m / 60),
        m % 60,
        hostTimezone,
      );
      if (slotStart.getTime() < now.getTime()) continue;
      const slotEnd = new Date(slotStart.getTime() + durationMs);
      const isBusy = busyIntervals.some((b) => overlaps(slotStart.getTime(), slotEnd.getTime(), b.start, b.end));
      if (!isBusy) slots.push({ startISO: slotStart.toISOString(), endISO: slotEnd.toISOString() });
    }
  }

  return slots;
}

/** One Google freebusy call for the whole window, not one per candidate
 * slot - cheaper and avoids ~50+ API calls per page view. */
export async function getAvailableSlots(
  db: TenantDb,
  params: { tenantId: string; userId: string; durationMinutes: number; hostTimezone?: string },
): Promise<Slot[]> {
  const hostTimezone = params.hostTimezone ?? "UTC";
  const now = new Date();
  const rangeEnd = new Date(now.getTime() + DAYS_AHEAD * 24 * 3600_000);

  const { busy } = await checkAvailability(db, {
    tenantId: params.tenantId,
    userId: params.userId,
    startISO: now.toISOString(),
    endISO: rangeEnd.toISOString(),
  });
  const busyIntervals = busy.map((b) => ({ start: new Date(b.start).getTime(), end: new Date(b.end).getTime() }));

  return computeAvailableSlots({ now, durationMinutes: params.durationMinutes, hostTimezone, busyIntervals });
}

/**
 * Finds-or-creates the Contact by email via PropertyUniqueValue - the exact
 * same uniqueness index createRecord() maintains for any "email"-unique
 * property, reused here as a lookup rather than inventing a parallel
 * "find record by property value" path.
 */
async function findOrCreateContactByEmail(
  db: TenantDb,
  params: { tenantId: string; email: string; name: string; actorId: string },
): Promise<string> {
  const contactType = await getObjectTypeByName(db, params.tenantId, "contact");
  const emailHash = hashPropertyValue(params.email);
  const existing = await db.propertyUniqueValue.findUnique({
    where: {
      objectTypeId_propertyName_valueHash: {
        objectTypeId: contactType.id,
        propertyName: "email",
        valueHash: emailHash,
      },
    },
  });
  if (existing) return existing.recordId;

  const created = await createRecord(db, {
    tenantId: params.tenantId,
    objectTypeId: contactType.id,
    properties: { email: params.email, first_name: params.name },
    actorType: "SYSTEM",
    actorId: params.actorId,
  });
  return created.id;
}

export async function bookSlot(params: {
  tenantId: string;
  pageId: string;
  startISO: string;
  visitorName: string;
  visitorEmail: string;
}) {
  return withTenant(params.tenantId, async (db) => {
    const page = await db.bookingPage.findFirstOrThrow({ where: { id: params.pageId, tenantId: params.tenantId } });
    const endISO = new Date(new Date(params.startISO).getTime() + page.durationMinutes * 60_000).toISOString();
    const actorId = `booking_page:${page.id}`;

    // Re-check right before booking: the page may have been open a while,
    // or two visitors raced for the same slot.
    const { isFree } = await checkAvailability(db, {
      tenantId: params.tenantId,
      userId: page.userId,
      startISO: params.startISO,
      endISO,
    });
    if (!isFree) {
      throw new SlotUnavailableError("That time is no longer available - please pick another slot.");
    }

    const contactId = await findOrCreateContactByEmail(db, {
      tenantId: params.tenantId,
      email: params.visitorEmail,
      name: params.visitorName,
      actorId,
    });

    const meetingType = await getObjectTypeByName(db, params.tenantId, "meeting");
    const meeting = await createRecord(db, {
      tenantId: params.tenantId,
      objectTypeId: meetingType.id,
      properties: { title: `Meeting with ${params.visitorName}`, start_time: params.startISO, end_time: endISO },
      actorType: "SYSTEM",
      actorId,
    });

    await createAssociation(db, {
      tenantId: params.tenantId,
      fromRecordId: meeting.id,
      toRecordId: contactId,
      fromObjectType: "meeting",
      toObjectType: "contact",
      label: "attendee",
      actorType: "SYSTEM",
      actorId,
    });

    const event = await createEvent(db, {
      tenantId: params.tenantId,
      userId: page.userId,
      summary: `Meeting with ${params.visitorName}`,
      startISO: params.startISO,
      endISO,
      attendeeEmails: [params.visitorEmail],
      actorType: "SYSTEM",
      actorId,
    });

    return { meetingId: meeting.id, event };
  });
}

export { CalendarNotConnectedError };
