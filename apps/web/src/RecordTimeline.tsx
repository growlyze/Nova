import { useEffect, useState } from "react";
import { api, type TimelineEntryDto } from "./api.js";

const KIND_ICON: Record<TimelineEntryDto["kind"], string> = {
  page_view: "\u{1F310}", // globe
  identify: "✨", // sparkles
  email: "✉️", // envelope
  call: "☎️", // phone
  sms: "\u{1F4AC}", // speech balloon
  audit: "\u{1F4DD}", // memo
  document_view: "\u{1F4C4}", // page facing up
  video_view: "\u{1F3A5}", // movie camera
  note: "\u{1F5D2}\u{FE0F}", // spiral note pad
  task: "\u{2611}\u{FE0F}", // check box with check
  meeting: "\u{1F4C5}", // calendar
};

/**
 * Activity-type filter chips above the timeline list (added 2026-12-07).
 * Pure client-side filtering of the already-fetched entries by `kind` - no
 * API change. Every TimelineEntryDto["kind"] is covered by exactly one
 * filter: the four website-tracking kinds (page_view/identify/document_view/
 * video_view) are grouped under "Website activity" since HubSpot-style
 * per-record timelines don't give each of those its own top-level tab, and
 * `audit` (property change history) is "Property changes".
 */
const TIMELINE_FILTERS: { label: string; kinds: TimelineEntryDto["kind"][] }[] = [
  { label: "All", kinds: [] },
  { label: "Notes", kinds: ["note"] },
  { label: "Emails", kinds: ["email"] },
  { label: "Calls", kinds: ["call"] },
  { label: "SMS", kinds: ["sms"] },
  { label: "Tasks", kinds: ["task"] },
  { label: "Meetings", kinds: ["meeting"] },
  { label: "Property changes", kinds: ["audit"] },
  { label: "Website activity", kinds: ["page_view", "identify", "document_view", "video_view"] },
];

/**
 * One merged, chronological activity feed on a record's detail page -
 * website visits, emails (with open/click state), calls, and audit history
 * all in one place. Nothing like this existed anywhere in the app before
 * 2026-12-02 (see trackingService.ts's getRecordTimeline) - CallActivity
 * and EmailSendLog both already had a recordId link, but nothing rendered
 * them. Mostly read-only - manual entries (notes, logged calls, quick-logged
 * tasks/meetings) are created by EngagementComposer, rendered directly
 * above this in ObjectWorkspace.tsx's RecordDetail, which bumps
 * `refreshKey` to make this refetch after a successful log.
 */
export function RecordTimeline({ objectType, recordId, refreshKey }: { objectType: string; recordId: string; refreshKey?: number }) {
  const [entries, setEntries] = useState<TimelineEntryDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeFilter, setActiveFilter] = useState(0);

  useEffect(() => {
    let cancelled = false;
    api
      .getRecordTimeline(objectType, recordId)
      .then((e) => !cancelled && setEntries(e))
      .catch((err) => !cancelled && setError(err instanceof Error ? err.message : "Failed to load activity"));
    return () => {
      cancelled = true;
    };
  }, [objectType, recordId, refreshKey]);

  const activeKinds = TIMELINE_FILTERS[activeFilter].kinds;
  const filteredEntries = entries === null ? null : activeKinds.length === 0 ? entries : entries.filter((e) => activeKinds.includes(e.kind));

  return (
    <section className="record-timeline">
      <h3>Activity</h3>
      {entries !== null && entries.length > 0 && (
        <div className="record-timeline-filters">
          {TIMELINE_FILTERS.map((f, i) => (
            <button
              key={f.label}
              type="button"
              className={i === activeFilter ? "record-timeline-filter active" : "record-timeline-filter"}
              onClick={() => setActiveFilter(i)}
            >
              {f.label}
            </button>
          ))}
        </div>
      )}
      {error && <p className="error">{error}</p>}
      {!error && entries === null && <p>Loading...</p>}
      {entries !== null && entries.length === 0 && (
        <p className="nova-hint">
          No activity recorded yet - website visits, email opens/clicks, and calls linked to this record will show up here.
        </p>
      )}
      {filteredEntries !== null && filteredEntries.length === 0 && entries !== null && entries.length > 0 && (
        <p className="nova-hint">No activity of this type yet.</p>
      )}
      {filteredEntries !== null && filteredEntries.length > 0 && (
        <ul className="record-timeline-list">
          {filteredEntries.map((e) => (
            <li key={e.id} className="record-timeline-item">
              <span className="record-timeline-icon" aria-hidden="true">
                {KIND_ICON[e.kind]}
              </span>
              <span className="record-timeline-body">
                <span className="record-timeline-summary">
                  {/* Parent-record timeline roll-up (added 2026-12-14) - only set on a
                      Company's timeline, for an entry rolled up from one of its
                      associated Contacts, so it's clear whose activity this is. */}
                  {e.sourceLabel && <span className="record-timeline-source">{e.sourceLabel}: </span>}
                  {e.summary}
                </span>
                <span className="record-timeline-time">{new Date(e.createdAt).toLocaleString()}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
