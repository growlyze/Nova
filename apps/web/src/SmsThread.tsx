import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, type CrmRecordDto, type SmsMessageDto } from "./api.js";

const STATUS_LABEL: Record<SmsMessageDto["status"], string> = {
  QUEUED: "Queued",
  SENT: "Sent",
  DELIVERED: "Delivered",
  FAILED: "Failed",
  UNDELIVERED: "Undelivered",
  RECEIVED: "Received",
};

/** GSM-7 approximation, same segment math every carrier/SMS product uses:
 * a single segment holds 160 chars, but once a message needs more than
 * one, concatenation headers eat 7 chars per segment, leaving 153. */
function segmentCount(body: string): number {
  if (body.length === 0) return 0;
  return body.length <= 160 ? 1 : Math.ceil(body.length / 153);
}

/**
 * Real two-way SMS (added 2026-12-05, see docs/ARCHITECTURE.md -> "Two-way
 * SMS") - a dedicated conversation thread, not folded into
 * EngagementComposer, since sending a text is a live action (hits Twilio)
 * and a reply can arrive asynchronously while the rep is looking at the
 * page - the one genuinely bidirectional channel on a record's detail
 * page, so this is the one that polls. Generic across every object type;
 * `defaultToNumber` is only a prefill from the record's own "phone"
 * property when it has one - always editable, since not every object type
 * does.
 */
export function SmsThread({
  objectType,
  recordId,
  defaultToNumber,
  onSent,
}: {
  objectType: string;
  recordId: string;
  defaultToNumber: string;
  onSent: () => void;
}) {
  const [messages, setMessages] = useState<SmsMessageDto[] | null>(null);
  const [toNumber, setToNumber] = useState(defaultToNumber);
  const [body, setBody] = useState("");
  const [cannedReplies, setCannedReplies] = useState<CrmRecordDto[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toNumberTouched = useRef(false);

  // Canned-reply snippet prefill (added 2026-12-09, see
  // docs/ARCHITECTURE.md -> "Canned-reply snippets in the SMS composer") -
  // same api.listRecords("canned_reply") mechanism EmailComposer.tsx
  // already uses, just loaded once on mount instead of lazily on open,
  // since this thread (unlike EmailComposer's collapsed-until-clicked
  // form) is always visible.
  useEffect(() => {
    api
      .listRecords("canned_reply")
      .then(setCannedReplies)
      .catch(() => {}); // snippet prefill is a convenience, not essential - fail silently
  }, []);

  function insertSnippet(cannedReplyId: string) {
    const reply = cannedReplies.find((r) => r.id === cannedReplyId);
    if (!reply) return;
    setBody(String(reply.properties.body ?? ""));
  }

  useEffect(() => {
    if (!toNumberTouched.current) setToNumber(defaultToNumber);
  }, [defaultToNumber]);

  useEffect(() => {
    let cancelled = false;
    function load() {
      api
        .listSms(objectType, recordId)
        .then((m) => !cancelled && setMessages(m))
        .catch((err) => !cancelled && setError(err instanceof Error ? err.message : "Failed to load messages"));
    }
    load();
    const interval = setInterval(load, 10000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [objectType, recordId]);

  async function send(e: FormEvent) {
    e.preventDefault();
    setSending(true);
    setError(null);
    try {
      await api.sendSms(objectType, recordId, { toNumber, body });
      setBody("");
      const refreshed = await api.listSms(objectType, recordId);
      setMessages(refreshed);
      onSent();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send text");
    } finally {
      setSending(false);
    }
  }

  const segments = segmentCount(body);
  const sorted = messages ? [...messages].sort((a, b) => a.createdAt.localeCompare(b.createdAt)) : null;

  return (
    <section className="sms-thread">
      <h3>Text messages</h3>
      {error && <p className="error">{error}</p>}
      {!error && sorted === null && <p>Loading...</p>}
      {sorted !== null && sorted.length === 0 && <p className="nova-hint">No texts yet - send one below.</p>}
      {sorted !== null && sorted.length > 0 && (
        <ul className="sms-thread-list">
          {sorted.map((m) => (
            <li key={m.id} className={`sms-bubble ${m.direction === "OUTBOUND" ? "sms-bubble-outbound" : "sms-bubble-inbound"}`}>
              <span className="sms-bubble-body">{m.body}</span>
              <span className="sms-bubble-meta">
                {new Date(m.createdAt).toLocaleString()}
                {m.direction === "OUTBOUND" && (
                  <span className="sms-bubble-status" title={m.errorCode ?? undefined}>
                    {" "}
                    · {STATUS_LABEL[m.status]}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}

      <form className="sms-compose" onSubmit={send}>
        <input
          placeholder="Phone number"
          value={toNumber}
          onChange={(e) => {
            toNumberTouched.current = true;
            setToNumber(e.target.value);
          }}
          required
        />
        {cannedReplies.length > 0 && (
          <select defaultValue="" onChange={(e) => insertSnippet(e.target.value)}>
            <option value="" disabled>
              Insert snippet...
            </option>
            {cannedReplies.map((r) => (
              <option key={r.id} value={r.id}>
                {r.primaryLabel ?? "Untitled"}
              </option>
            ))}
          </select>
        )}
        <textarea placeholder="Write a text..." value={body} onChange={(e) => setBody(e.target.value)} required />
        <div className="sms-compose-footer">
          <span className="sms-segment-counter">
            {body.length}/160 · {segments} segment{segments === 1 ? "" : "s"}
          </span>
          <button type="submit" disabled={sending || !toNumber.trim() || !body.trim()}>
            Send text
          </button>
        </div>
      </form>
    </section>
  );
}
