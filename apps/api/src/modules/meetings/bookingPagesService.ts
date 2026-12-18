import { prisma, withTenant, type TenantDb } from "@nova/db";
import { brand } from "@nova/config";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord, ValidationError } from "../records/recordsService.js";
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

/** Matches a bare `{{meeting_link}}` or a specific `{{meeting_link:<id>}}` -
 * see renderMeetingLinks below. */
const MEETING_LINK_TAG_PATTERN = /\{\{\s*meeting_link(?::([a-zA-Z0-9-]+))?\s*\}\}/g;

/**
 * Resolves `{{meeting_link}}`/`{{meeting_link:<bookingPageId>}}` merge tags
 * to a real booking URL (added 2026-12-16, see docs/ARCHITECTURE.md ->
 * "Meeting-link merge tag"). The resulting URL is plain text in the body -
 * emailSender.ts's buildTrackedHtml already auto-hyperlinks every bare URL
 * it finds, so no separate "wrap it in an <a>" step is needed here.
 *
 * A BARE tag means "whoever is actually sending this" - resolved to
 * `senderUserId`'s own oldest booking page (there's no "primary page"
 * concept yet, so "oldest" is the one deterministic choice). This is what
 * fixes the real HubSpot complaint that a shared/team sequence's meeting
 * link resolves to whoever wrote the template, not whoever is actually
 * running it - `senderUserId` is the actual sender (the composer's
 * session user, or a sequence enrollment's `enrolledByUserId`), not the
 * sequence's creator. A SPECIFIC `{{meeting_link:<id>}}` is a deliberate
 * reference to one exact page, which may belong to anyone on the tenant
 * (not just senderUserId) - lets a rep intentionally point at a
 * colleague's page.
 *
 * An unresolved tag (no booking pages for the sender, or an id that
 * doesn't exist in this tenant) is left exactly as-is in the body - same
 * graceful-degradation posture as emailSender.ts's renderTemplate for an
 * unknown `{{property}}` placeholder, never silently blanked.
 */
export async function renderMeetingLinks(
  db: TenantDb,
  body: string,
  params: { tenantId: string; senderUserId?: string | null },
): Promise<string> {
  MEETING_LINK_TAG_PATTERN.lastIndex = 0;
  if (!MEETING_LINK_TAG_PATTERN.test(body)) return body;
  MEETING_LINK_TAG_PATTERN.lastIndex = 0;

  const tenant = await db.tenant.findUniqueOrThrow({ where: { id: params.tenantId } });

  const defaultPage = params.senderUserId
    ? await db.bookingPage.findFirst({
        where: { tenantId: params.tenantId, userId: params.senderUserId },
        orderBy: { createdAt: "asc" },
        select: { id: true },
      })
    : null;

  const specificIds = Array.from(body.matchAll(MEETING_LINK_TAG_PATTERN))
    .map((m) => m[1])
    .filter((id): id is string => !!id);
  const specificPages =
    specificIds.length > 0
      ? await db.bookingPage.findMany({ where: { tenantId: params.tenantId, id: { in: specificIds } }, select: { id: true } })
      : [];
  const specificIdSet = new Set(specificPages.map((p) => p.id));

  return body.replace(MEETING_LINK_TAG_PATTERN, (match, bookingPageId?: string) => {
    if (bookingPageId) {
      return specificIdSet.has(bookingPageId) ? `${brand.url}/public/book/${tenant.slug}/${bookingPageId}` : match;
    }
    return defaultPage ? `${brand.url}/public/book/${tenant.slug}/${defaultPage.id}` : match;
  });
}

function assertValidTimeZone(timeZone: string): void {
  if (!isValidTimeZone(timeZone)) {
    throw new InvalidTimeZoneError(`"${timeZone}" is not a recognized timezone.`);
  }
}

export async function createBookingPage(
  db: TenantDb,
  params: {
    tenantId: string;
    userId: string;
    name: string;
    durationMinutes?: number;
    hostTimezone?: string;
    rotationUserIds?: string[];
    bufferBeforeMinutes?: number;
    bufferAfterMinutes?: number;
    minimumNoticeHours?: number;
    /** Group meeting links (added 2026-12-18, see docs/ARCHITECTURE.md ->
     * "Group meeting links") - `rotationUserIds` becomes the required
     * host set (every one of them must be free, not just one), so it
     * must name at least 2 hosts; a single "group" of one host isn't a
     * group meeting. */
    isGroupMeeting?: boolean;
  },
) {
  if (params.hostTimezone) assertValidTimeZone(params.hostTimezone);
  if (params.isGroupMeeting && (params.rotationUserIds?.length ?? 0) < 2) {
    throw new ValidationError("A group meeting link needs at least 2 hosts selected.");
  }
  return db.bookingPage.create({
    data: {
      tenantId: params.tenantId,
      userId: params.userId,
      name: params.name,
      durationMinutes: params.durationMinutes ?? 30,
      hostTimezone: params.hostTimezone ?? "UTC",
      rotationUserIds: params.rotationUserIds?.length ? params.rotationUserIds : undefined,
      bufferBeforeMinutes: params.bufferBeforeMinutes ?? 0,
      bufferAfterMinutes: params.bufferAfterMinutes ?? 0,
      minimumNoticeHours: params.minimumNoticeHours ?? 0,
      isGroupMeeting: params.isGroupMeeting ?? false,
    },
  });
}

export async function updateBookingPageTimezone(db: TenantDb, tenantId: string, pageId: string, hostTimezone: string) {
  assertValidTimeZone(hostTimezone);
  const { count } = await db.bookingPage.updateMany({ where: { id: pageId, tenantId }, data: { hostTimezone } });
  if (count === 0) throw new Error("Booking page not found");
}

/** Lets an existing page's buffer/notice settings be edited after creation -
 * parallel to updateBookingPageTimezone above. Each field is independently
 * optional so a caller can update just one. */
export async function updateBookingPageScheduling(
  db: TenantDb,
  tenantId: string,
  pageId: string,
  params: { bufferBeforeMinutes?: number; bufferAfterMinutes?: number; minimumNoticeHours?: number },
) {
  const data: Record<string, number> = {};
  if (params.bufferBeforeMinutes !== undefined) data.bufferBeforeMinutes = params.bufferBeforeMinutes;
  if (params.bufferAfterMinutes !== undefined) data.bufferAfterMinutes = params.bufferAfterMinutes;
  if (params.minimumNoticeHours !== undefined) data.minimumNoticeHours = params.minimumNoticeHours;
  if (Object.keys(data).length === 0) return;

  const { count } = await db.bookingPage.updateMany({ where: { id: pageId, tenantId }, data });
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
  /** Flexible buffer time & minimum notice (added 2026-12-18, see
   * docs/ARCHITECTURE.md -> "Flexible buffer time & minimum notice on
   * booking pages") - all default to 0, exactly this function's behavior
   * before the feature existed. bufferBeforeMinutes/bufferAfterMinutes pad
   * each busy interval so a slot can't be offered right up against an
   * existing meeting; minimumNoticeHours pushes the earliest offerable
   * slot forward from `now`. */
  bufferBeforeMinutes?: number;
  bufferAfterMinutes?: number;
  minimumNoticeHours?: number;
}): Slot[] {
  const { now, durationMinutes, hostTimezone, busyIntervals } = params;
  const bufferBeforeMs = (params.bufferBeforeMinutes ?? 0) * 60_000;
  const bufferAfterMs = (params.bufferAfterMinutes ?? 0) * 60_000;
  const earliestBookable = now.getTime() + (params.minimumNoticeHours ?? 0) * 3600_000;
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
      if (slotStart.getTime() < earliestBookable) continue;
      const slotEnd = new Date(slotStart.getTime() + durationMs);
      // Buffer padding: the slot's OWN window is what must stay clear of
      // every busy interval, padded by the configured buffer on each side -
      // equivalent to padding the busy intervals instead, but phrased this
      // way it reads as "this slot, plus the room it needs around it".
      const isBusy = busyIntervals.some((b) => overlaps(slotStart.getTime() - bufferBeforeMs, slotEnd.getTime() + bufferAfterMs, b.start, b.end));
      if (!isBusy) slots.push({ startISO: slotStart.toISOString(), endISO: slotEnd.toISOString() });
    }
  }

  return slots;
}

/**
 * Picks who gets a rotation booking: the available candidate (per
 * `availability`) with the lowest existing load (per `loadCounts`), ties
 * broken by original array order. Pure/no I/O so it's directly unit-
 * testable without mocking the calendar or DB - the availability check and
 * load count are both computed by the caller first. Returns null if no
 * candidate is available (caller should treat that as "slot unavailable",
 * same as the single-host path's existing SlotUnavailableError).
 */
export function pickRotationHost(params: {
  candidates: string[];
  availability: Record<string, boolean>;
  loadCounts: Record<string, number>;
}): string | null {
  const available = params.candidates.filter((id) => params.availability[id]);
  if (available.length === 0) return null;
  return available.reduce((best, id) => ((params.loadCounts[id] ?? 0) < (params.loadCounts[best] ?? 0) ? id : best));
}

/** One Google freebusy call for the whole window, not one per candidate
 * slot - cheaper and avoids ~50+ API calls per page view. For a rotation
 * page (multiple hostUserIds), a slot is in the final result if ANY host
 * is free for it - computed per-host then unioned, since the goal is
 * showing the visitor every time *someone* on the team can meet, not just
 * the one host they'd have gotten pre-rotation. A host with no connected
 * calendar is treated as having zero free slots rather than failing the
 * whole request - only rethrown if EVERY host is unconnected (preserves
 * the single-host page's existing 503 behavior).
 *
 * `requireAllHostsFree` (group meeting links, added 2026-12-18, see
 * docs/ARCHITECTURE.md -> "Group meeting links") flips that to real
 * group semantics: a slot only counts if EVERY host in `hostUserIds` is
 * free for it (an intersection of each host's own available slots,
 * tracked via a per-slot count that must reach `hostUserIds.length`
 * rather than just 1), and a single disconnected host fails the whole
 * request immediately - there's no way to vouch "everyone is free" for a
 * host whose calendar was never even checked. */
export async function getAvailableSlots(
  db: TenantDb,
  params: {
    tenantId: string;
    hostUserIds: string[];
    durationMinutes: number;
    hostTimezone?: string;
    bufferBeforeMinutes?: number;
    bufferAfterMinutes?: number;
    minimumNoticeHours?: number;
    requireAllHostsFree?: boolean;
  },
): Promise<Slot[]> {
  const hostTimezone = params.hostTimezone ?? "UTC";
  const now = new Date();
  const rangeEnd = new Date(now.getTime() + DAYS_AHEAD * 24 * 3600_000);

  const slotCounts = new Map<string, number>();
  const slotByStart = new Map<string, Slot>();
  let notConnectedCount = 0;

  for (const userId of params.hostUserIds) {
    let busyIntervals: { start: number; end: number }[];
    try {
      const { busy } = await checkAvailability(db, {
        tenantId: params.tenantId,
        userId,
        startISO: now.toISOString(),
        endISO: rangeEnd.toISOString(),
      });
      busyIntervals = busy.map((b) => ({ start: new Date(b.start).getTime(), end: new Date(b.end).getTime() }));
    } catch (err) {
      if (err instanceof CalendarNotConnectedError) {
        if (params.requireAllHostsFree) {
          throw new CalendarNotConnectedError("Not every host on this group meeting page has connected their calendar yet.");
        }
        notConnectedCount++;
        continue;
      }
      throw err;
    }

    const hostSlots = computeAvailableSlots({
      now,
      durationMinutes: params.durationMinutes,
      hostTimezone,
      busyIntervals,
      bufferBeforeMinutes: params.bufferBeforeMinutes,
      bufferAfterMinutes: params.bufferAfterMinutes,
      minimumNoticeHours: params.minimumNoticeHours,
    });
    for (const slot of hostSlots) {
      slotCounts.set(slot.startISO, (slotCounts.get(slot.startISO) ?? 0) + 1);
      slotByStart.set(slot.startISO, slot);
    }
  }

  if (notConnectedCount === params.hostUserIds.length) {
    throw new CalendarNotConnectedError("No host on this booking page has a connected calendar yet.");
  }

  const requiredCount = params.requireAllHostsFree ? params.hostUserIds.length : 1;
  const slots = Array.from(slotCounts.entries())
    .filter(([, count]) => count >= requiredCount)
    .map(([startISO]) => slotByStart.get(startISO)!);

  slots.sort((a, b) => a.startISO.localeCompare(b.startISO));
  return slots;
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

async function countMeetingsForHost(
  db: TenantDb,
  params: { tenantId: string; objectTypeId: string; pageId: string; userId: string },
): Promise<number> {
  return db.crmRecord.count({
    where: {
      tenantId: params.tenantId,
      objectTypeId: params.objectTypeId,
      properties: { path: ["booking_page_id"], equals: params.pageId },
      AND: [{ properties: { path: ["host_user_id"], equals: params.userId } }],
    },
  });
}

/**
 * Picks which host actually gets this booking. Single-host pages (no
 * `rotationUserIds`) keep today's behavior exactly - `page.userId` is the
 * only candidate. Rotation pages re-check availability per candidate (a
 * host with no connected calendar is simply excluded, not a hard error -
 * only one host configuration being broken shouldn't take the whole page
 * down) and pick the least-loaded available one. Load is "how many
 * meetings this host already has from this specific page" - not a strict
 * alternating turn order, because a strict turn would hand an unavailable
 * host's turn to nobody instead of the next person who can actually meet.
 */
/** Pad the final re-check window by the same buffer computeAvailableSlots
 * applied when it first offered this slot - otherwise a slot that was
 * correctly excluded from the listing (too close to a busy event) could
 * still slip through this final re-check, which never saw the buffer.
 * Shared by assignHost and assignGroupHosts below. */
function padBookingWindow(params: {
  startISO: string;
  endISO: string;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
}): { startISO: string; endISO: string } {
  return {
    startISO: new Date(new Date(params.startISO).getTime() - params.bufferBeforeMinutes * 60_000).toISOString(),
    endISO: new Date(new Date(params.endISO).getTime() + params.bufferAfterMinutes * 60_000).toISOString(),
  };
}

async function assignHost(
  db: TenantDb,
  params: {
    tenantId: string;
    page: { id: string; userId: string; rotationUserIds: unknown; bufferBeforeMinutes: number; bufferAfterMinutes: number };
    startISO: string;
    endISO: string;
  },
): Promise<string> {
  const rotationUserIds = Array.isArray(params.page.rotationUserIds) ? (params.page.rotationUserIds as string[]) : [];
  const candidates = rotationUserIds.length > 0 ? rotationUserIds : [params.page.userId];

  const { startISO: paddedStartISO, endISO: paddedEndISO } = padBookingWindow({
    startISO: params.startISO,
    endISO: params.endISO,
    bufferBeforeMinutes: params.page.bufferBeforeMinutes,
    bufferAfterMinutes: params.page.bufferAfterMinutes,
  });

  if (candidates.length === 1) {
    const { isFree } = await checkAvailability(db, {
      tenantId: params.tenantId,
      userId: candidates[0],
      startISO: paddedStartISO,
      endISO: paddedEndISO,
    });
    if (!isFree) throw new SlotUnavailableError("That time is no longer available - please pick another slot.");
    return candidates[0];
  }

  const availability: Record<string, boolean> = {};
  for (const userId of candidates) {
    try {
      const { isFree } = await checkAvailability(db, { tenantId: params.tenantId, userId, startISO: paddedStartISO, endISO: paddedEndISO });
      availability[userId] = isFree;
    } catch (err) {
      if (err instanceof CalendarNotConnectedError) {
        availability[userId] = false;
        continue;
      }
      throw err;
    }
  }

  const meetingType = await getObjectTypeByName(db, params.tenantId, "meeting");
  const loadCounts: Record<string, number> = {};
  for (const userId of candidates) {
    loadCounts[userId] = await countMeetingsForHost(db, {
      tenantId: params.tenantId,
      objectTypeId: meetingType.id,
      pageId: params.page.id,
      userId,
    });
  }

  const picked = pickRotationHost({ candidates, availability, loadCounts });
  if (!picked) throw new SlotUnavailableError("That time is no longer available - please pick another slot.");
  return picked;
}

/**
 * Group meeting links (added 2026-12-18, see docs/ARCHITECTURE.md ->
 * "Group meeting links") - the group-mode sibling of assignHost above.
 * Every host named in `rotationUserIds` must be free for the SAME slot
 * (real HubSpot group-link semantics: the whole team meets together,
 * not rotation's "pick the least-loaded available one"). If even one
 * host is busy, or their calendar can't be checked at all, the whole
 * booking fails rather than silently dropping a host from the meeting.
 */
async function assignGroupHosts(
  db: TenantDb,
  params: {
    tenantId: string;
    page: { rotationUserIds: unknown; bufferBeforeMinutes: number; bufferAfterMinutes: number };
    startISO: string;
    endISO: string;
  },
): Promise<string[]> {
  const hostUserIds = Array.isArray(params.page.rotationUserIds) ? (params.page.rotationUserIds as string[]) : [];
  const { startISO, endISO } = padBookingWindow({
    startISO: params.startISO,
    endISO: params.endISO,
    bufferBeforeMinutes: params.page.bufferBeforeMinutes,
    bufferAfterMinutes: params.page.bufferAfterMinutes,
  });

  for (const userId of hostUserIds) {
    let isFree: boolean;
    try {
      ({ isFree } = await checkAvailability(db, { tenantId: params.tenantId, userId, startISO, endISO }));
    } catch (err) {
      if (err instanceof CalendarNotConnectedError) {
        throw new SlotUnavailableError("That time could not be confirmed for every host - please pick another slot.");
      }
      throw err;
    }
    if (!isFree) throw new SlotUnavailableError("That time is no longer available for every host - please pick another slot.");
  }

  return hostUserIds;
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
    // or two visitors raced for the same slot. Minimum notice is re-asserted
    // here too (not just in computeAvailableSlots) since the listed slots
    // could have gone stale while the visitor had the page open.
    const earliestBookable = Date.now() + page.minimumNoticeHours * 3600_000;
    if (new Date(params.startISO).getTime() < earliestBookable) {
      throw new SlotUnavailableError("That time no longer meets the minimum notice required - please pick another slot.");
    }

    // Group pages (added 2026-12-18, see docs/ARCHITECTURE.md -> "Group
    // meeting links") require EVERY rotationUserIds host to be free for the
    // same slot; the first host is treated as the organizer (event owner,
    // host_user_id) and the rest are additional calendar invitees.
    const hostUserIds = page.isGroupMeeting
      ? await assignGroupHosts(db, { tenantId: params.tenantId, page, startISO: params.startISO, endISO })
      : [await assignHost(db, { tenantId: params.tenantId, page, startISO: params.startISO, endISO })];
    const hostUserId = hostUserIds[0];
    const otherHostIds = hostUserIds.slice(1);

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
      properties: {
        title: `Meeting with ${params.visitorName}`,
        start_time: params.startISO,
        end_time: endISO,
        host_user_id: hostUserId,
        booking_page_id: page.id,
        ...(page.isGroupMeeting ? { attendee_user_ids: JSON.stringify(hostUserIds) } : {}),
      },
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

    // The calendar event lives on the organizing (first) host's calendar;
    // the other group hosts are invited as attendees alongside the visitor.
    const otherHosts = otherHostIds.length
      ? await db.user.findMany({ where: { id: { in: otherHostIds }, tenantId: params.tenantId }, select: { email: true } })
      : [];
    const event = await createEvent(db, {
      tenantId: params.tenantId,
      userId: hostUserId,
      summary: `Meeting with ${params.visitorName}`,
      startISO: params.startISO,
      endISO,
      attendeeEmails: [params.visitorEmail, ...otherHosts.map((u) => u.email)],
      actorType: "SYSTEM",
      actorId,
    });

    return { meetingId: meeting.id, event };
  });
}

export { CalendarNotConnectedError };
