import { Fragment, useEffect, useState, type FormEvent } from "react";
import { api, type CrmRecordDto, type EmailBlastDto, type EmailBlastVariantStatsDto, type ListDto, type SubscriptionTypeDto } from "./api.js";

/** Live standings for a blast currently running an A/B test (or already
 * finished one) - fetched on demand via a refresh button, not polled on an
 * interval, to keep this simple (added 2026-12-07, see
 * docs/ARCHITECTURE.md -> "A/B subject-line testing for Email Blasts"). */
function VariantStats({ blastId }: { blastId: string }) {
  const [stats, setStats] = useState<EmailBlastVariantStatsDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      setStats(await api.getEmailBlastVariantStats(blastId));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load variant stats");
    }
  }

  useEffect(() => {
    load();
  }, [blastId]);

  if (error) return <p className="error">{error}</p>;
  if (!stats) return null;

  return (
    <div>
      <button type="button" onClick={load}>
        Refresh standings
      </button>
      <table>
        <thead>
          <tr>
            <th>Variant</th>
            <th>Sent</th>
            <th>Opened</th>
            <th>Open rate</th>
            <th>Clicked</th>
            <th>Click rate</th>
          </tr>
        </thead>
        <tbody>
          {stats.map((s) => (
            <tr key={s.variant}>
              <td>{s.variant}</td>
              <td>{s.sent}</td>
              <td>{s.opened}</td>
              <td>{s.openRatePct}%</td>
              <td>{s.clicked}</td>
              <td>{s.clickRatePct}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function EmailBlasts() {
  const [blasts, setBlasts] = useState<EmailBlastDto[]>([]);
  const [lists, setLists] = useState<ListDto[]>([]);
  const [subscriptionTypes, setSubscriptionTypes] = useState<SubscriptionTypeDto[]>([]);
  const [listId, setListId] = useState("");
  const [excludeListId, setExcludeListId] = useState("");
  const [subscriptionTypeId, setSubscriptionTypeId] = useState("");
  const [name, setName] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [abTest, setAbTest] = useState(false);
  const [sendTimeOptimized, setSendTimeOptimized] = useState(false);
  const [subjectB, setSubjectB] = useState("");
  const [testPercent, setTestPercent] = useState("20");
  const [winnerMetric, setWinnerMetric] = useState<"open_rate" | "click_rate">("open_rate");
  const [testDurationHours, setTestDurationHours] = useState("4");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [expandedStatsFor, setExpandedStatsFor] = useState<string | null>(null);
  const [templates, setTemplates] = useState<CrmRecordDto[]>([]);

  async function refresh() {
    try {
      const [b, l, s] = await Promise.all([api.listEmailBlasts(), api.listLists(), api.listSubscriptionTypes()]);
      setBlasts(b);
      setLists(l);
      setSubscriptionTypes(s);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load email blasts");
    }
  }

  useEffect(() => {
    refresh();
    api
      .listRecords("email_template")
      .then(setTemplates)
      .catch(() => {}); // template prefill is a convenience, not essential - fail silently
  }, []);

  function insertTemplate(templateId: string) {
    const template = templates.find((t) => t.id === templateId);
    if (!template) return;
    const templateSubject = template.properties.subject;
    if (typeof templateSubject === "string" && templateSubject) setSubject(templateSubject);
    setBody(String(template.properties.body ?? ""));
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    try {
      await api.createEmailBlast({
        listId,
        name,
        subject,
        body,
        subscriptionTypeId: subscriptionTypeId || undefined,
        excludeListId: excludeListId || undefined,
        sendTimeOptimized: !abTest && sendTimeOptimized,
        ...(abTest
          ? {
              subjectB,
              testPercent: Number(testPercent),
              winnerMetric,
              testDurationHours: Number(testDurationHours),
            }
          : {}),
      });
      setName("");
      setSubject("");
      setBody("");
      setSubscriptionTypeId("");
      setExcludeListId("");
      setAbTest(false);
      setSendTimeOptimized(false);
      setSubjectB("");
      setTestPercent("20");
      setWinnerMetric("open_rate");
      setTestDurationHours("4");
      setError(null);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create blast");
    }
  }

  async function send(blastId: string) {
    if (!window.confirm("Send this email to every current member of its list right now? This can't be undone.")) return;
    try {
      await api.sendEmailBlast(blastId);
      setNotice("Sent.");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send blast");
    }
  }

  async function finalizeTest(blastId: string) {
    if (!window.confirm("Pick the winning variant now and send it to the rest of the list? This can't be undone.")) return;
    try {
      await api.finalizeEmailBlastTest(blastId);
      setNotice("Winner picked and sent to the remainder of the list.");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to finalize test");
    }
  }

  async function remove(blastId: string) {
    await api.deleteEmailBlast(blastId);
    refresh();
  }

  return (
    <section>
      <h2>Email blasts</h2>
      <p>
        A one-time email to every member of a List - different from Sequences, which enroll one contact at a time
        over multiple steps. Subject/body support <code>{"{{property_name}}"}</code> placeholders filled per
        recipient.
      </p>

      <h3>New blast</h3>
      <form className="inline-form" onSubmit={create}>
        <select value={listId} onChange={(e) => setListId(e.target.value)} required>
          <option value="">Send to list...</option>
          {lists.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
        {lists.length > 0 && (
          <select value={excludeListId} onChange={(e) => setExcludeListId(e.target.value)}>
            <option value="">No exclude list</option>
            {lists
              .filter((l) => l.id !== listId)
              .map((l) => (
                <option key={l.id} value={l.id}>
                  Exclude: {l.name}
                </option>
              ))}
          </select>
        )}
        <input placeholder="Internal name" value={name} onChange={(e) => setName(e.target.value)} required />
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
        <input placeholder="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} required />
        <input placeholder="Body" value={body} onChange={(e) => setBody(e.target.value)} required />
        {subscriptionTypes.length > 0 && (
          <select value={subscriptionTypeId} onChange={(e) => setSubscriptionTypeId(e.target.value)}>
            <option value="">No subscription category</option>
            {subscriptionTypes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}
        <label>
          <input type="checkbox" checked={abTest} onChange={(e) => setAbTest(e.target.checked)} />
          Enable A/B subject line test
        </label>
        {!abTest && (
          <label>
            <input type="checkbox" checked={sendTimeOptimized} onChange={(e) => setSendTimeOptimized(e.target.checked)} />
            Send each recipient at their best time
          </label>
        )}
        {sendTimeOptimized && !abTest && (
          <p className="nova-hint">
            Recipients are drip-sent over the hours/days after "Send now" is clicked, each timed to their own
            historical best-open-hour (from past email opens). A recipient with no open history yet is sent
            immediately.
          </p>
        )}
        {abTest && (
          <div>
            <input placeholder="Subject B" value={subjectB} onChange={(e) => setSubjectB(e.target.value)} required />
            <label>
              Test sample %
              <input
                type="number"
                min={1}
                max={100}
                value={testPercent}
                onChange={(e) => setTestPercent(e.target.value)}
                required
              />
            </label>
            <label>
              Winning metric
              <select value={winnerMetric} onChange={(e) => setWinnerMetric(e.target.value as "open_rate" | "click_rate")}>
                <option value="open_rate">Open rate</option>
                <option value="click_rate">Click rate</option>
              </select>
            </label>
            <label>
              Test duration (hours)
              <input
                type="number"
                min={1}
                value={testDurationHours}
                onChange={(e) => setTestDurationHours(e.target.value)}
                required
              />
            </label>
          </div>
        )}
        <button type="submit" disabled={!listId}>
          Save as draft
        </button>
      </form>
      {notice && <p>{notice}</p>}
      {error && <p className="error">{error}</p>}

      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>List</th>
            <th>Status</th>
            <th>Recipients</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {blasts.map((b) => (
            <Fragment key={b.id}>
              <tr>
                <td>{b.name}</td>
                <td>
                  {b.list.name}
                  {b.excludeList && <span className="nova-hint"> (excl. {b.excludeList.name})</span>}
                </td>
                <td>
                  {b.status}
                  {b.status === "sending" && b.sendTimeOptimized && " (drip-sending at each recipient's best time)"}
                  {b.status === "sent" && b.subjectB !== null && b.winningVariant && ` (variant ${b.winningVariant} won)`}
                </td>
                <td>{b.recipientCount ?? "-"}</td>
                <td>
                  {b.status === "draft" && (
                    <button type="button" onClick={() => send(b.id)}>
                      Send now
                    </button>
                  )}
                  {b.status === "testing" && (
                    <>
                      <button type="button" onClick={() => setExpandedStatsFor(expandedStatsFor === b.id ? null : b.id)}>
                        {expandedStatsFor === b.id ? "Hide standings" : "Show standings"}
                      </button>
                      <button type="button" onClick={() => finalizeTest(b.id)}>
                        Pick winner now
                      </button>
                    </>
                  )}
                  {b.status === "sent" && b.subjectB !== null && (
                    <button type="button" onClick={() => setExpandedStatsFor(expandedStatsFor === b.id ? null : b.id)}>
                      {expandedStatsFor === b.id ? "Hide results" : "Show results"}
                    </button>
                  )}
                  <button type="button" onClick={() => remove(b.id)}>
                    Delete
                  </button>
                </td>
              </tr>
              {expandedStatsFor === b.id && (
                <tr>
                  <td colSpan={5}>
                    <VariantStats blastId={b.id} />
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
          {blasts.length === 0 && (
            <tr>
              <td colSpan={5}>No email blasts yet.</td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}
