import { useEffect, useState } from "react";
import { api, type TimelineEntryDto } from "./api.js";

const KIND_ICON: Record<TimelineEntryDto["kind"], string> = {
  page_view: "\u{1F310}", // globe
  identify: "✨", // sparkles
  email: "✉️", // envelope
  call: "☎️", // phone
  audit: "\u{1F4DD}", // memo
  document_view: "\u{1F4C4}", // page facing up
  video_view: "\u{1F3A5}", // movie camera
};

/**
 * One merged, chronological activity feed on a record's detail page -
 * website visits, emails (with open/click state), calls, and audit history
 * all in one place. Nothing like this existed anywhere in the app before
 * 2026-12-02 (see trackingService.ts's getRecordTimeline) - CallActivity
 * and EmailSendLog both already had a recordId link, but nothing rendered
 * them. Read-only; lives directly below Associations in ObjectWorkspace.tsx.
 */
export function RecordTimeline({ objectType, recordId }: { objectType: string; recordId: string }) {
  const [entries, setEntries] = useState<TimelineEntryDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getRecordTimeline(objectType, recordId)
      .then((e) => !cancelled && setEntries(e))
      .catch((err) => !cancelled && setError(err instanceof Error ? err.message : "Failed to load activity"));
    return () => {
      cancelled = true;
    };
  }, [objectType, recordId]);

  return (
    <section className="record-timeline">
      <h3>Activity</h3>
      {error && <p className="error">{error}</p>}
      {!error && entries === null && <p>Loading...</p>}
      {entries !== null && entries.length === 0 && (
        <p className="nova-hint">
          No activity recorded yet - website visits, email opens/clicks, and calls linked to this record will show up here.
        </p>
      )}
      {entries !== null && entries.length > 0 && (
        <ul className="record-timeline-list">
          {entries.map((e) => (
            <li key={e.id} className="record-timeline-item">
              <span className="record-timeline-icon" aria-hidden="true">
                {KIND_ICON[e.kind]}
              </span>
              <span className="record-timeline-body">
                <span className="record-timeline-summary">{e.summary}</span>
                <span className="record-timeline-time">{new Date(e.createdAt).toLocaleString()}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
