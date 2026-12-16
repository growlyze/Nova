import { useEffect, useState, type FormEvent } from "react";
import { api, type BookingPageDto, type CrmRecordDto } from "./api.js";

/**
 * One-off "send email from this record" (added 2026-12-07, see
 * docs/ARCHITECTURE.md -> "One-off email composer") - HubSpot's record
 * pages have this as a first-class action next to Notes/Calls/Tasks/
 * Meetings; before this, every send in this app went through an
 * EmailSequence step. Same collapsed-until-clicked shape as
 * EngagementComposer.tsx (mounted right beside it), not the live polling
 * thread shape SmsThread.tsx uses - this is a one-way send with no
 * reply-threading (a separate, larger, deliberately out-of-scope item), so
 * there is nothing to poll for. Past sends (one-off or sequence-driven,
 * indistinguishable here - both just write EmailSendLog rows with the same
 * `recordId`) show up in the existing RecordTimeline's "Emails" filter tab
 * rather than being re-listed here a second time.
 *
 * Generic across every object type - `defaultToAddress` is only a prefill
 * from the record's own "email" property when it has one (not every object
 * type does, e.g. Company/Deal), always editable.
 */
export function EmailComposer({
  objectType,
  recordId,
  defaultToAddress,
  onSent,
}: {
  objectType: string;
  recordId: string;
  defaultToAddress: string;
  onSent: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [toAddress, setToAddress] = useState(defaultToAddress);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [cannedReplies, setCannedReplies] = useState<CrmRecordDto[]>([]);
  const [templates, setTemplates] = useState<CrmRecordDto[]>([]);
  const [bookingPages, setBookingPages] = useState<BookingPageDto[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setToAddress(defaultToAddress);
  }, [defaultToAddress]);

  function toggle() {
    setOpen((current) => !current);
    setError(null);
    setNotice(null);
  }

  useEffect(() => {
    if (!open || cannedReplies.length > 0) return;
    api
      .listRecords("canned_reply")
      .then(setCannedReplies)
      .catch(() => {}); // snippet prefill is a convenience, not essential - fail silently
  }, [open, cannedReplies.length]);

  useEffect(() => {
    if (!open || templates.length > 0) return;
    api
      .listRecords("email_template")
      .then(setTemplates)
      .catch(() => {}); // template prefill is a convenience, not essential - fail silently
  }, [open, templates.length]);

  useEffect(() => {
    if (!open || bookingPages.length > 0) return;
    api
      .listBookingPages()
      .then(setBookingPages)
      .catch(() => {}); // meeting-link picker is a convenience, not essential - fail silently
  }, [open, bookingPages.length]);

  function insertSnippet(cannedReplyId: string) {
    const reply = cannedReplies.find((r) => r.id === cannedReplyId);
    if (!reply) return;
    if (!subject && reply.primaryLabel) setSubject(reply.primaryLabel);
    setBody(String(reply.properties.body ?? ""));
  }

  function insertTemplate(templateId: string) {
    const template = templates.find((t) => t.id === templateId);
    if (!template) return;
    // Unlike a snippet, a template's own subject always wins - that's the
    // whole point of a template carrying one.
    const templateSubject = template.properties.subject;
    if (typeof templateSubject === "string" && templateSubject) setSubject(templateSubject);
    setBody(String(template.properties.body ?? ""));
  }

  // Bare "mine" resolves at send time to the sender's own booking page
  // (see docs/ARCHITECTURE.md -> "Meeting-link merge tag") - a specific
  // page id is a deliberate reference, e.g. to a colleague's page.
  function insertMeetingLink(bookingPageId: string) {
    const tag = bookingPageId === "mine" ? "{{meeting_link}}" : `{{meeting_link:${bookingPageId}}}`;
    setBody((current) => (current ? `${current} ${tag}` : tag));
  }

  async function send(e: FormEvent) {
    e.preventDefault();
    setSending(true);
    setError(null);
    setNotice(null);
    try {
      await api.sendRecordEmail(objectType, recordId, { toAddress, subject, body });
      setSubject("");
      setBody("");
      setNotice("Email sent.");
      setOpen(false);
      onSent();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send email");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="email-composer">
      <div className="tabs" role="tablist">
        <button type="button" role="tab" aria-selected={open} className={open ? "active" : ""} onClick={toggle}>
          Email
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {!open && notice && <p className="nova-hint">{notice}</p>}

      {open && (
        <form className="email-composer-form" onSubmit={send}>
          <input
            type="email"
            placeholder="To address"
            value={toAddress}
            onChange={(e) => setToAddress(e.target.value)}
            required
          />
          <input placeholder="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} required />
          {templates.length > 0 && (
            <select defaultValue="" onChange={(e) => insertTemplate(e.target.value)}>
              <option value="" disabled>
                Use template...
              </option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {String(t.properties.name ?? "Untitled")}
                </option>
              ))}
            </select>
          )}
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
          {bookingPages.length > 0 && (
            <select defaultValue="" onChange={(e) => insertMeetingLink(e.target.value)}>
              <option value="" disabled>
                Insert meeting link...
              </option>
              <option value="mine">My default link</option>
              {bookingPages.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          <textarea placeholder="Write an email..." value={body} onChange={(e) => setBody(e.target.value)} required />
          <button type="submit" disabled={sending || !toAddress.trim() || !subject.trim() || !body.trim()}>
            Send email
          </button>
        </form>
      )}
    </div>
  );
}
