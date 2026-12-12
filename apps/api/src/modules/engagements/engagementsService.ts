import type { TenantDb } from "@nova/db";
import type { ActorType } from "@prisma/client";
import { recordAudit } from "../audit/auditService.js";
import { createRecord } from "../records/recordsService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createAssociation } from "../associations/associationsService.js";
import { createEvent, CalendarNotConnectedError } from "../calendar/calendarService.js";
import { evaluateTriggersForRecord } from "../workflows/workflowEngine.js";
import { notifyMentionedUsers } from "../notifications/notificationsService.js";

export type EngagementInput =
  | { type: "note"; body: string }
  | { type: "call"; direction: "INBOUND" | "OUTBOUND"; durationSeconds?: number; notes?: string; outcome?: string }
  | { type: "task"; subject: string; dueDate?: string }
  | { type: "meeting"; title: string; startTime: string; durationMinutes?: number };

export type CalendarSyncResult =
  | { synced: true; eventUrl: string }
  | { synced: false; reason: "not_connected" | "not_applicable" | "error" };

/**
 * Manual engagement logging (added 2026-12-05, see docs/ARCHITECTURE.md ->
 * "Manual engagement logging"): lets a rep log a Note / Call / Task /
 * Meeting directly from any record's detail page, generically, with no
 * per-object-type branching - the one thing every HubSpot object page has
 * that this app's generic RecordDetail (ObjectWorkspace.tsx) didn't.
 *
 * Deliberately reuses existing machinery instead of inventing parallel
 * storage for each type:
 * - "note" writes the one genuinely new model, `Note`.
 * - "call" writes a plain `CallActivity` row - the same model the real
 *   Twilio-backed calling feature already writes, just created directly
 *   instead of via a live call (see `fromNumber`/`toNumber` placeholders
 *   below - a manually logged call usually has no real caller-id to record).
 * - "task"/"meeting" are NOT new models at all - `task` and `meeting` are
 *   already full object types. Logging one is just `createRecord` + the
 *   existing `createAssociation` linking it back to the record you're on,
 *   so it shows up anywhere else associations already render (and still
 *   fires any workflow a tenant has wired to "task created"/"meeting
 *   created", exactly as if it had been created the long way).
 *
 * The one piece that needed new wiring: a quick-logged task/meeting creates
 * a *different* CrmRecord, so none of its own AuditLog/CallActivity/Note
 * rows are scoped to the record you were actually viewing - without
 * something extra, it would be invisible in that record's own Activity
 * timeline until you went digging through Associations. recordAudit's
 * "engagement.logged" entry below, scoped to the ORIGINATING record's id,
 * is that something extra - trackingService.ts's getRecordTimeline()
 * recognizes this specific action and renders it as its own "task"/"meeting"
 * timeline entry (see its doc comment) instead of a generic audit line.
 *
 * A quick-logged meeting also gets the same real-Google-Calendar sync the
 * public booking page already does (added 2026-12-09, see
 * docs/ARCHITECTURE.md -> "Manual meeting sync to Google Calendar") -
 * best-effort: it's attempted only when the actor is a real USER (not the AI
 * assistant or a system actor, neither of which has a personal calendar to
 * sync to) and never blocks the record from being created - a user with no
 * calendar connected, or a transient Google API failure, just means the
 * meeting stays CRM-only, same as before this existed. The caller gets a
 * `calendarSync` result back so the UI can say so.
 */
export async function logEngagement(
  db: TenantDb,
  params: {
    tenantId: string;
    objectType: string;
    recordId: string;
    actorType: ActorType;
    actorId: string;
    input: EngagementInput;
  },
) {
  const { tenantId, recordId, actorType, actorId, input } = params;

  if (input.type === "note") {
    const note = await db.note.create({
      data: { tenantId, recordId, body: input.body, authorType: actorType, authorId: actorId },
    });
    // @mentions in notes (added 2026-12-12) - best-effort, same posture as
    // notifyUserPropertyAssignments elsewhere: a notification is a side
    // effect of logging the note, never allowed to fail it.
    await notifyMentionedUsers(db, { tenantId, objectType: params.objectType, recordId, body: input.body, actorId }).catch(() => {});
    return note;
  }

  if (input.type === "call") {
    const call = await db.callActivity.create({
      data: {
        tenantId,
        recordId,
        direction: input.direction,
        // A manually logged call usually has no real phone numbers to show -
        // these columns are NOT NULL (unlike notes/durationSeconds), so a
        // clear placeholder beats a fake-looking blank string.
        fromNumber: "Manually logged",
        toNumber: "Manually logged",
        status: "COMPLETED",
        durationSeconds: input.durationSeconds,
        notes: input.notes,
        outcome: input.outcome,
        createdBy: actorId,
      },
    });
    await evaluateTriggersForRecord(db, "call_logged", { tenantId, recordId: call.recordId, actorType, actorId });
    return call;
  }

  // task / meeting: create the record the normal way, associate it back to
  // the record this was logged from, then make sure that shows up in THAT
  // record's own timeline (see doc comment above).
  const objectTypeName = input.type;
  const objectType = await getObjectTypeByName(db, tenantId, objectTypeName);
  const originObjectType = await getObjectTypeByName(db, tenantId, params.objectType);

  let endTimeISO: string | undefined;
  let calendarSync: CalendarSyncResult | undefined;
  if (input.type === "meeting") {
    endTimeISO = new Date(
      new Date(input.startTime).getTime() + (input.durationMinutes ?? 30) * 60_000,
    ).toISOString();
    calendarSync = await trySyncMeetingToCalendar(db, {
      tenantId,
      actorType,
      actorId,
      originObjectType: params.objectType,
      originRecordId: recordId,
      title: input.title,
      startISO: input.startTime,
      endISO: endTimeISO,
    });
  }

  const eventUrl = calendarSync?.synced ? calendarSync.eventUrl : undefined;
  const properties: Record<string, unknown> =
    input.type === "task"
      ? { subject: input.subject, ...(input.dueDate ? { due_date: input.dueDate } : {}) }
      : {
          title: input.title,
          start_time: input.startTime,
          end_time: endTimeISO,
          ...(eventUrl ? { location_url: eventUrl } : {}),
        };
  const primaryLabel = input.type === "task" ? input.subject : input.title;

  const created = await createRecord(db, {
    tenantId,
    objectTypeId: objectType.id,
    properties,
    primaryLabel,
    actorType,
    actorId,
  });

  const label = input.type === "task" ? "Task" : "Meeting";
  await createAssociation(db, {
    tenantId,
    fromRecordId: recordId,
    toRecordId: created.id,
    fromObjectType: originObjectType.name,
    toObjectType: objectTypeName,
    label,
    actorType,
    actorId,
  });

  await recordAudit(db, {
    tenantId,
    actorType,
    actorId,
    action: "engagement.logged",
    objectType: params.objectType,
    recordId,
    after: { kind: input.type, summary: `${label} logged: "${primaryLabel}"`, linkedRecordId: created.id },
  });

  return calendarSync ? { ...created, calendarSync } : created;
}

/** Best-effort: never throws, never blocks the meeting record from being
 * created. Skipped entirely for non-USER actors (AI/SYSTEM have no personal
 * calendar to sync to). When the origin record is a contact, its email (if
 * any) is invited as an attendee, same as the public booking page does for
 * the visitor who booked. */
async function trySyncMeetingToCalendar(
  db: TenantDb,
  params: {
    tenantId: string;
    actorType: ActorType;
    actorId: string;
    originObjectType: string;
    originRecordId: string;
    title: string;
    startISO: string;
    endISO: string;
  },
): Promise<CalendarSyncResult> {
  if (params.actorType !== "USER") return { synced: false, reason: "not_applicable" };

  let attendeeEmails: string[] | undefined;
  if (params.originObjectType === "contact") {
    const origin = await db.crmRecord.findFirst({ where: { id: params.originRecordId, tenantId: params.tenantId } });
    const email = (origin?.properties as Record<string, unknown> | undefined)?.email;
    if (typeof email === "string" && email) attendeeEmails = [email];
  }

  try {
    const event = await createEvent(db, {
      tenantId: params.tenantId,
      userId: params.actorId,
      summary: params.title,
      startISO: params.startISO,
      endISO: params.endISO,
      attendeeEmails,
      actorType: params.actorType,
      actorId: params.actorId,
    });
    return { synced: true, eventUrl: event.htmlLink };
  } catch (err) {
    if (err instanceof CalendarNotConnectedError) return { synced: false, reason: "not_connected" };
    return { synced: false, reason: "error" };
  }
}
