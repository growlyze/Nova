import type { TenantDb } from "@nova/db";
import { prisma } from "@nova/db";
import { brand } from "@nova/config";
import { findOrCreateContactByEmail } from "../records/contactLookup.js";
import { updateRecord } from "../records/recordsService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";

/**
 * Real cross-session visitor tracking on a tenant's OWN external website -
 * the mechanic this app had nothing resembling before 2026-12-02 (see
 * docs/ARCHITECTURE.md -> "Website visitor tracking" and
 * docs/CHANGELOG.md). PageView (pagesService.ts) only ever covered views of
 * Nova's own hosted LandingPages; this covers the tenant's real external
 * site via the embeddable snippet served from publicTrackingRoutes.ts.
 *
 * The flow: trackingScript.ts generates and persists a random token in the
 * visitor's browser localStorage (scoped to the TENANT's own site, so it's
 * genuinely first-party and survives across pages/sessions there), and sends
 * it with every event. getOrCreateVisitor keys on that token, never on
 * cookies/IP/fingerprinting - no visitor identity exists here until the
 * tenant's site hands one back on a later call, by design: nothing is ever
 * inferred, only remembered.
 */

async function getOrCreateVisitor(db: TenantDb, tenantId: string, token: string) {
  const existing = await db.trackingVisitor.findUnique({ where: { token } });
  if (existing && existing.tenantId === tenantId) {
    return db.trackingVisitor.update({
      where: { id: existing.id },
      data: { lastSeenAt: new Date() },
    });
  }
  // Either genuinely new, or the token collided with another tenant's row
  // (shouldn't happen - tokens are random uuids - but falling through to a
  // fresh row is safer than trusting a cross-tenant match).
  return db.trackingVisitor.create({ data: { tenantId, token } });
}

export async function recordTrackingEvent(
  db: TenantDb,
  params: {
    tenantId: string;
    visitorToken: string;
    url: string;
    referrer?: string | null;
    utmSource?: string | null;
    utmMedium?: string | null;
    utmCampaign?: string | null;
  },
) {
  const visitor = await getOrCreateVisitor(db, params.tenantId, params.visitorToken);
  await db.trackingEvent.create({
    data: {
      tenantId: params.tenantId,
      visitorId: visitor.id,
      type: "PAGE_VIEW",
      url: params.url,
      referrer: params.referrer || undefined,
      utmSource: params.utmSource || undefined,
      utmMedium: params.utmMedium || undefined,
      utmCampaign: params.utmCampaign || undefined,
    },
  });
}

/**
 * De-anonymization: the moment an anonymous visitor supplies an email
 * (submitting an embedded lead form, or an explicit `identify` call from the
 * tenant's own JS - publicTrackingRoutes.ts), every event this visitor token
 * EVER generated becomes attributable to a real Contact going forward -
 * `recordId` is set once and never cleared. `recordId`, when given, is used
 * directly instead of re-deriving the contact from `email` - callers that
 * already created/updated a specific record (e.g. a lead form that targets a
 * non-Contact object type) attach that exact record, not a second
 * email-matched Contact.
 */
export async function identifyVisitor(
  db: TenantDb,
  params: { tenantId: string; visitorToken: string; email?: string; name?: string; recordId?: string },
) {
  const visitor = await getOrCreateVisitor(db, params.tenantId, params.visitorToken);
  if (visitor.recordId) return visitor; // already identified - never re-derive onto a second record

  const recordId =
    params.recordId ??
    (params.email
      ? await findOrCreateContactByEmail(db, {
          tenantId: params.tenantId,
          email: params.email,
          name: params.name,
          actorId: "tracking_identify",
        })
      : null);
  if (!recordId) return visitor;

  const updated = await db.trackingVisitor.update({
    where: { id: visitor.id },
    data: { recordId, identifiedAt: new Date() },
  });
  await db.trackingEvent.create({
    data: { tenantId: params.tenantId, visitorId: visitor.id, type: "IDENTIFY", url: "" },
  });

  // Best-effort, same posture as every other analytics write in this app -
  // never lets a source-attribution hiccup fail the identify call itself.
  await stampSourceAttribution(db, { tenantId: params.tenantId, visitorId: visitor.id, recordId }).catch(() => {});

  return updated;
}

function safeHostname(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/**
 * UTM/source attribution on Contacts (added 2026-12-02 - see
 * docs/ARCHITECTURE.md -> "UTM/source attribution on Contacts"). Computes
 * first-touch ("original") and most-recent ("latest") source from this
 * visitor's own PAGE_VIEW history, using the same three-tier precedence
 * pagesService.ts's getPageAnalytics already established: an explicit
 * utm_source wins, else the referrer's hostname, else "direct". Runs once,
 * at the moment a visitor is first identified - NOT on every later page
 * view (identifyVisitor already short-circuits on an already-identified
 * visitor above), so this never turns into a `property_changed` workflow
 * trigger + audit-log entry on every single page load.
 */
async function stampSourceAttribution(db: TenantDb, params: { tenantId: string; visitorId: string; recordId: string }) {
  const record = await db.crmRecord.findUnique({
    where: { id: params.recordId },
    include: { objectType: true },
  });
  // Only "contact" carries original_utm_source/latest_utm_source
  // (seedDefaults.ts) - a lead form that targets some other object type has
  // nowhere meaningful to put this.
  if (!record || record.objectType.name !== "contact") return;

  const events = await db.trackingEvent.findMany({
    where: { visitorId: params.visitorId, type: "PAGE_VIEW" },
    orderBy: { createdAt: "asc" },
  });
  if (events.length === 0) return;

  const sourceOf = (e: (typeof events)[number]) => e.utmSource || (e.referrer ? safeHostname(e.referrer) : null) || "direct";
  const original = sourceOf(events[0]);
  const latest = sourceOf(events[events.length - 1]);

  const existingProps = record.properties as Record<string, unknown>;
  await updateRecord(db, {
    tenantId: params.tenantId,
    recordId: params.recordId,
    properties: {
      latest_utm_source: latest,
      ...(existingProps.original_utm_source ? {} : { original_utm_source: original }),
    },
    actorType: "SYSTEM",
    actorId: "tracking_identify",
  });
}

/** The exact <script> tag text a tenant pastes onto their own external
 * website - see docs/DEPLOY.md's embed instructions. Points at THIS Nova
 * instance's own public URL, not the tenant's domain - the whole reason the
 * ingest routes need their own permissive CORS (publicTrackingRoutes.ts). */
export function getTrackingSnippet(tenantSlug: string): string {
  return `<script async src="${brand.url}/public/tracking/${tenantSlug}/t.js"></script>`;
}

export interface TimelineEntry {
  id: string;
  kind: "page_view" | "identify" | "email" | "call" | "sms" | "audit" | "document_view" | "video_view" | "note" | "task" | "meeting";
  createdAt: Date;
  summary: string;
  details?: Record<string, unknown>;
  /** Parent-record timeline roll-up (added 2026-12-14, see
   * docs/ARCHITECTURE.md -> "Parent-record timeline roll-up") - unset for
   * an entry that belongs to the record actually being viewed; set to an
   * associated Contact's own id/display name when this entry was rolled
   * up from one of a Company's associated Contacts instead. */
  sourceRecordId?: string;
  sourceLabel?: string;
}

/**
 * The single-record half of getRecordTimeline below - every source that
 * can reliably name ONE record, with no notion of rolling up any other
 * record's activity. Factored out so the Company roll-up (see
 * getRecordTimeline) can call this once per associated Contact without
 * duplicating the whole 8-source fan-out.
 */
async function getOwnTimelineEntries(db: TenantDb, tenantId: string, recordId: string, take: number): Promise<TimelineEntry[]> {
  const [trackingEvents, emails, calls, smsMessages, auditEntries, documentViews, videoViews, notes] = await Promise.all([
    db.trackingEvent.findMany({
      where: { tenantId, visitor: { recordId } },
      orderBy: { createdAt: "desc" },
      take,
    }),
    db.emailSendLog.findMany({ where: { tenantId, recordId }, orderBy: { createdAt: "desc" }, take }),
    db.callActivity.findMany({ where: { tenantId, recordId }, orderBy: { createdAt: "desc" }, take }),
    db.smsMessage.findMany({ where: { tenantId, recordId }, orderBy: { createdAt: "desc" }, take }),
    db.auditLog.findMany({ where: { tenantId, recordId }, orderBy: { createdAt: "desc" }, take }),
    // Only a view through a per-recipient DocumentShare link names a
    // record at all (salesDocumentsService.ts's createDocumentShare) - the
    // original generic shareable link's views stay anonymous, by design.
    db.documentView.findMany({
      where: { tenantId, share: { recordId } },
      include: { document: { select: { title: true } } },
      orderBy: { createdAt: "desc" },
      take,
    }),
    db.videoView.findMany({
      where: { tenantId, share: { recordId } },
      include: { video: { select: { title: true } } },
      orderBy: { createdAt: "desc" },
      take,
    }),
    db.note.findMany({ where: { tenantId, recordId }, orderBy: { createdAt: "desc" }, take }),
  ]);

  const entries: TimelineEntry[] = [
    ...trackingEvents.map((e): TimelineEntry => ({
      id: e.id,
      kind: e.type === "IDENTIFY" ? "identify" : "page_view",
      createdAt: e.createdAt,
      summary: e.type === "IDENTIFY" ? "Identified as this contact" : `Viewed ${e.url || "a page"}`,
      details: { referrer: e.referrer, utmSource: e.utmSource, utmMedium: e.utmMedium, utmCampaign: e.utmCampaign },
    })),
    ...emails.map((e): TimelineEntry => ({
      id: e.id,
      kind: "email",
      createdAt: e.createdAt,
      summary: `Email "${e.subject}" ${e.status}${e.openedAt ? ", opened" : ""}${e.firstClickedAt ? ", clicked" : ""}`,
      details: { status: e.status, openedAt: e.openedAt, firstClickedAt: e.firstClickedAt, clickCount: e.clickCount },
    })),
    ...calls.map((c): TimelineEntry => ({
      id: c.id,
      kind: "call",
      createdAt: c.createdAt,
      summary: `${c.direction === "INBOUND" ? "Inbound" : "Outbound"} call, ${c.status.toLowerCase()}${c.durationSeconds ? ` (${c.durationSeconds}s)` : ""}${c.notes ? ` - ${c.notes}` : ""}`,
      details: { status: c.status, durationSeconds: c.durationSeconds, recordingUrl: c.recordingUrl, notes: c.notes },
    })),
    ...smsMessages.map((s): TimelineEntry => {
      const truncated = s.body.length > 140 ? `${s.body.slice(0, 140)}…` : s.body;
      return {
        id: s.id,
        kind: "sms",
        createdAt: s.createdAt,
        summary: `${s.direction === "INBOUND" ? "Inbound" : "Outbound"} text: "${truncated}"`,
        details: { status: s.status, errorCode: s.errorCode },
      };
    }),
    ...notes.map((n): TimelineEntry => ({
      id: n.id,
      kind: "note",
      createdAt: n.createdAt,
      summary: n.body.length > 140 ? `${n.body.slice(0, 140)}…` : n.body,
    })),
    ...auditEntries
      // "record.update" is too noisy at field-level granularity for a
      // glance-able feed (full detail stays in each property's own History
      // disclosure); "engagement.logged" entries get their own richer
      // kind/summary below instead of the generic one-liner every other
      // audit action gets here (see engagementsService.ts's doc comment).
      .filter((a) => a.action !== "record.update" && a.action !== "engagement.logged")
      .map((a): TimelineEntry => ({
        id: a.id,
        kind: "audit",
        createdAt: a.createdAt,
        summary: a.action.replace(/[._]/g, " "),
      })),
    ...auditEntries
      .filter((a) => a.action === "engagement.logged")
      .map((a): TimelineEntry => {
        const after = a.after as { kind: "task" | "meeting"; summary: string } | null;
        return {
          id: a.id,
          kind: after?.kind ?? "audit",
          createdAt: a.createdAt,
          summary: after?.summary ?? "Logged an engagement",
        };
      }),
    ...documentViews.map((v): TimelineEntry => ({
      id: v.id,
      kind: "document_view",
      createdAt: v.createdAt,
      summary: `Viewed document "${v.document.title}"`,
      details: { referrer: v.referrer },
    })),
    ...videoViews.map((v): TimelineEntry => ({
      id: v.id,
      kind: "video_view",
      createdAt: v.createdAt,
      summary: `Watched video "${v.video.title}"`,
      details: { referrer: v.referrer },
    })),
  ];

  entries.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return entries.slice(0, take);
}

// A Company with many associated Contacts shouldn't fan out into hundreds
// of per-contact timeline queries - same cost concern getLastActivityTimestamps'
// own doc comment raises about this 8-source fan-out being too expensive to
// call once per record for more than a handful of records.
const ROLLUP_CONTACT_CAP = 20;

/** Every Contact associated with a Company, any association label - same
 * "no fixed company-contact label, pull everything regardless" reality
 * targetAccountsService.ts's own getAssociatedRecordsByType already
 * established for the buying-committee feature; this is the same shape,
 * just without that feature's visibility filter (a Company's own timeline
 * view has no per-contact visibility gate today). */
async function getAssociatedContactIds(db: TenantDb, tenantId: string, companyRecordId: string): Promise<{ id: string; primaryLabel: string | null }[]> {
  const contactType = await getObjectTypeByName(db, tenantId, "contact");
  const associations = await db.association.findMany({
    where: { tenantId, OR: [{ fromRecordId: companyRecordId }, { toRecordId: companyRecordId }] },
  });
  const otherIds = associations.map((a) => (a.fromRecordId === companyRecordId ? a.toRecordId : a.fromRecordId));
  return db.crmRecord.findMany({
    where: { tenantId, id: { in: otherIds }, objectTypeId: contactType.id },
    select: { id: true, primaryLabel: true },
    take: ROLLUP_CONTACT_CAP,
  });
}

/**
 * One merged, chronological activity feed for a single record - the piece
 * that was missing entirely before this (see the audit note in
 * docs/CHANGELOG.md): CallActivity and EmailSendLog already had a recordId
 * link, but nothing rendered them anywhere. Pulls from every source that
 * can reliably name a record: website tracking events (via
 * TrackingVisitor.recordId, once identified), sent emails (open/click
 * state included), calls, and the general audit trail (covers record
 * creation/updates, including ones made via a lead form or workflow). Also
 * includes manually logged engagements (added 2026-12-05, see
 * engagementsService.ts) - Notes directly, and quick-logged tasks/meetings
 * via their own "engagement.logged" audit entries. Live-computed, never
 * cached or paginated beyond `take` - same philosophy as every other report
 * in this app (see pagesService.ts's getPageAnalytics).
 *
 * Parent-record timeline roll-up (added 2026-12-14, see
 * docs/ARCHITECTURE.md -> "Parent-record timeline roll-up") - fifth and
 * final item from the sixth HubSpot-gap audit. `objectTypeName` is only
 * used to detect a Company (matching HubSpot's own real behavior, which
 * rolls this up for Company and nothing else - a Deal's timeline still
 * only shows the Deal's own activity); every other object type behaves
 * exactly as before this feature. When rolling up, each associated
 * Contact's own entries (capped at ROLLUP_CONTACT_CAP contacts) are
 * tagged with `sourceRecordId`/`sourceLabel` so the UI can show which
 * contact an entry came from, merged with the Company's own entries, and
 * re-sorted/re-capped at `take` across the combined set.
 */
export async function getRecordTimeline(
  db: TenantDb,
  tenantId: string,
  recordId: string,
  take = 100,
  objectTypeName?: string,
): Promise<TimelineEntry[]> {
  const ownEntries = await getOwnTimelineEntries(db, tenantId, recordId, take);
  if (objectTypeName !== "company") return ownEntries;

  const contacts = await getAssociatedContactIds(db, tenantId, recordId);
  if (contacts.length === 0) return ownEntries;

  const rolledUp = (
    await Promise.all(
      contacts.map(async (contact) => {
        const entries = await getOwnTimelineEntries(db, tenantId, contact.id, take);
        return entries.map((e): TimelineEntry => ({ ...e, sourceRecordId: contact.id, sourceLabel: contact.primaryLabel ?? "Contact" }));
      }),
    )
  ).flat();

  const merged = [...ownEntries, ...rolledUp];
  merged.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return merged.slice(0, take);
}

/**
 * Bulk "when did each of these records last have real activity" lookup
 * (added 2026-12-07, see docs/ARCHITECTURE.md -> "Deal-rot staleness
 * badge") - the batch version of the single-record `getRecordTimeline`
 * above, for views that need a staleness signal across many records at
 * once (a pipeline board) without N full per-record timeline fetches.
 * Fully generic: takes a bare list of record ids, with no notion of
 * object type anywhere, so the same lookup works for Deal, Ticket, or any
 * other pipelined object type.
 *
 * Deliberately a narrower set of sources than getRecordTimeline's full
 * feed - AuditLog, Note, CallActivity, SmsMessage, EmailSendLog. These
 * cover record creation, every property edit, and every real human
 * touchpoint (notes/calls/texts/emails). Omits the website-tracking/
 * document/video-view sources (TrackingEvent, DocumentView, VideoView):
 * those are keyed indirectly through a visitor/share relation rather than
 * a direct `recordId` column, which would need a join per source instead
 * of a flat `groupBy`, and are a weak staleness signal for a Deal/Ticket
 * in the first place (a contact's own page views, not the deal's).
 */
export async function getLastActivityTimestamps(
  db: TenantDb,
  tenantId: string,
  recordIds: string[],
): Promise<Record<string, Date | null>> {
  const result: Record<string, Date | null> = {};
  for (const id of recordIds) result[id] = null;
  if (recordIds.length === 0) return result;

  const where = { tenantId, recordId: { in: recordIds } };
  const [auditMax, noteMax, callMax, smsMax, emailMax] = await Promise.all([
    db.auditLog.groupBy({ by: ["recordId"], where, _max: { createdAt: true } }),
    db.note.groupBy({ by: ["recordId"], where, _max: { createdAt: true } }),
    db.callActivity.groupBy({ by: ["recordId"], where, _max: { createdAt: true } }),
    db.smsMessage.groupBy({ by: ["recordId"], where, _max: { createdAt: true } }),
    db.emailSendLog.groupBy({ by: ["recordId"], where, _max: { createdAt: true } }),
  ]);

  for (const group of [auditMax, noteMax, callMax, smsMax, emailMax]) {
    for (const row of group) {
      const recordId = row.recordId;
      const max = row._max.createdAt;
      if (!recordId || !max) continue;
      const current = result[recordId];
      if (!current || max > current) result[recordId] = max;
    }
  }

  return result;
}

/** For the public ingest routes only - no session exists yet, tenant
 * scoping starts from the slug, same pattern as publicPagesRoutes.ts and
 * publicLeadFormRoutes.ts. */
export async function resolveTenantBySlug(tenantSlug: string) {
  return prisma.tenant.findUnique({ where: { slug: tenantSlug } });
}
