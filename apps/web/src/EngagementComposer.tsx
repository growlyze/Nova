import { useState, type FormEvent } from "react";
import { api, CALL_OUTCOMES, CALL_OUTCOME_LABELS, type CallOutcome, type EngagementInput } from "./api.js";

const SYNC_SKIP_MESSAGE: Record<"not_connected" | "not_applicable" | "error", string | null> = {
  // "Connect it from the Calendar section" - matches the wording used by
  // calendarService.ts's CalendarNotConnectedError for the same situation
  // elsewhere in the app (AI assistant tools, booking pages).
  not_connected: "Meeting logged, but not synced to your Google Calendar - connect it from the Calendar section first.",
  error: "Meeting logged, but syncing to your Google Calendar failed - try again later.",
  not_applicable: null,
};

type EngagementType = EngagementInput["type"];

const TYPE_LABEL: Record<EngagementType, string> = {
  note: "Note",
  call: "Call",
  task: "Task",
  meeting: "Meeting",
};

/**
 * Manual engagement logging (added 2026-12-05, see docs/ARCHITECTURE.md ->
 * "Manual engagement logging") - a row of buttons above RecordTimeline in
 * ObjectWorkspace.tsx's RecordDetail, one per engagement type. Clicking one
 * expands its own small inline form (same expand/collapse interaction as
 * PropertyHistoryDisclosure); only one is open at a time. Generic across
 * every object type - nothing here branches on `objectType`.
 */
export function EngagementComposer({
  objectType,
  recordId,
  onLogged,
}: {
  objectType: string;
  recordId: string;
  onLogged: () => void;
}) {
  const [open, setOpen] = useState<EngagementType | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [noteBody, setNoteBody] = useState("");
  const [callDirection, setCallDirection] = useState<"OUTBOUND" | "INBOUND">("OUTBOUND");
  const [callDuration, setCallDuration] = useState("");
  const [callNotes, setCallNotes] = useState("");
  const [callOutcome, setCallOutcome] = useState<CallOutcome | "">("");
  const [taskSubject, setTaskSubject] = useState("");
  const [taskDueDate, setTaskDueDate] = useState("");
  const [meetingTitle, setMeetingTitle] = useState("");
  const [meetingStart, setMeetingStart] = useState("");
  const [meetingDuration, setMeetingDuration] = useState("30");

  function toggle(type: EngagementType) {
    setOpen((current) => (current === type ? null : type));
    setError(null);
    setNotice(null);
  }

  function resetForms() {
    setNoteBody("");
    setCallDirection("OUTBOUND");
    setCallDuration("");
    setCallNotes("");
    setCallOutcome("");
    setTaskSubject("");
    setTaskDueDate("");
    setMeetingTitle("");
    setMeetingStart("");
    setMeetingDuration("30");
  }

  async function submit(e: FormEvent, input: EngagementInput) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api.logEngagement(objectType, recordId, input);
      if (result.calendarSync && !result.calendarSync.synced) {
        setNotice(SYNC_SKIP_MESSAGE[result.calendarSync.reason]);
      }
      resetForms();
      setOpen(null);
      onLogged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to log this");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="engagement-composer">
      <div className="tabs" role="tablist">
        {(Object.keys(TYPE_LABEL) as EngagementType[]).map((type) => (
          <button
            key={type}
            type="button"
            role="tab"
            aria-selected={open === type}
            className={open === type ? "active" : ""}
            onClick={() => toggle(type)}
          >
            {TYPE_LABEL[type]}
          </button>
        ))}
      </div>
      {error && <p className="error">{error}</p>}
      {notice && <p className="nova-hint">{notice}</p>}

      {open === "note" && (
        <form className="engagement-composer-form" onSubmit={(e) => submit(e, { type: "note", body: noteBody })}>
          <textarea
            placeholder="Write a note... type @Full Name to notify a teammate"
            value={noteBody}
            onChange={(e) => setNoteBody(e.target.value)}
            required
          />
          <p className="nova-hint">Type a teammate&apos;s full name after @ (e.g. &quot;@Jane Doe&quot;) to notify them.</p>
          <button type="submit" disabled={submitting || !noteBody.trim()}>
            Log note
          </button>
        </form>
      )}

      {open === "call" && (
        <form
          className="inline-form engagement-composer-form"
          onSubmit={(e) =>
            submit(e, {
              type: "call",
              direction: callDirection,
              durationSeconds: callDuration ? Number(callDuration) : undefined,
              notes: callNotes || undefined,
              outcome: callOutcome || undefined,
            })
          }
        >
          <select value={callDirection} onChange={(e) => setCallDirection(e.target.value as "OUTBOUND" | "INBOUND")}>
            <option value="OUTBOUND">Outbound</option>
            <option value="INBOUND">Inbound</option>
          </select>
          <input
            type="number"
            min="0"
            placeholder="Duration (seconds)"
            value={callDuration}
            onChange={(e) => setCallDuration(e.target.value)}
          />
          <input placeholder="What did you discuss?" value={callNotes} onChange={(e) => setCallNotes(e.target.value)} />
          <select value={callOutcome} onChange={(e) => setCallOutcome(e.target.value as CallOutcome | "")}>
            <option value="">Outcome...</option>
            {CALL_OUTCOMES.map((o) => (
              <option key={o} value={o}>
                {CALL_OUTCOME_LABELS[o]}
              </option>
            ))}
          </select>
          <button type="submit" disabled={submitting}>
            Log call
          </button>
        </form>
      )}

      {open === "task" && (
        <form
          className="inline-form engagement-composer-form"
          onSubmit={(e) => submit(e, { type: "task", subject: taskSubject, dueDate: taskDueDate || undefined })}
        >
          <input placeholder="Task subject" value={taskSubject} onChange={(e) => setTaskSubject(e.target.value)} required />
          <input type="date" value={taskDueDate} onChange={(e) => setTaskDueDate(e.target.value)} />
          <button type="submit" disabled={submitting || !taskSubject.trim()}>
            Create task
          </button>
        </form>
      )}

      {open === "meeting" && (
        <form
          className="inline-form engagement-composer-form"
          onSubmit={(e) =>
            submit(e, {
              type: "meeting",
              title: meetingTitle,
              startTime: new Date(meetingStart).toISOString(),
              durationMinutes: Number(meetingDuration),
            })
          }
        >
          <input placeholder="Meeting title" value={meetingTitle} onChange={(e) => setMeetingTitle(e.target.value)} required />
          <input type="datetime-local" value={meetingStart} onChange={(e) => setMeetingStart(e.target.value)} required />
          <select value={meetingDuration} onChange={(e) => setMeetingDuration(e.target.value)}>
            <option value="15">15 min</option>
            <option value="30">30 min</option>
            <option value="45">45 min</option>
            <option value="60">60 min</option>
          </select>
          <button type="submit" disabled={submitting || !meetingTitle.trim() || !meetingStart}>
            Create meeting
          </button>
        </form>
      )}
    </div>
  );
}
