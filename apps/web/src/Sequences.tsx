import { Fragment, useEffect, useState, type FormEvent } from "react";
import {
  api,
  type BookingPageDto,
  type CrmRecordDto,
  type EmailSequenceDto,
  type EmailSequenceStepDto,
  type SequenceAnalyticsDto,
} from "./api.js";
import { useObjectTypes } from "./objectTypesContext.js";

export function Sequences() {
  const { objectTypes } = useObjectTypes();
  const [sequences, setSequences] = useState<EmailSequenceDto[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [objectType, setObjectType] = useState("");

  async function refresh() {
    try {
      setSequences(await api.listSequences());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load sequences");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function createSeq(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const created = await api.createSequence({ name, objectType });
      setName("");
      setObjectType("");
      await refresh();
      setExpandedId(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create sequence");
    }
  }

  async function toggle(seq: EmailSequenceDto) {
    await api.setSequenceActive(seq.id, !seq.isActive);
    refresh();
  }

  async function remove(sequenceId: string) {
    await api.deleteSequence(sequenceId);
    if (expandedId === sequenceId) setExpandedId(null);
    refresh();
  }

  return (
    <section>
      <h2>Email sequences</h2>

      <h3>New sequence</h3>
      <form className="inline-form" onSubmit={createSeq}>
        <input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} required />
        <select value={objectType} onChange={(e) => setObjectType(e.target.value)} required>
          <option value="">Enrolls object type...</option>
          {objectTypes.map((t) => (
            <option key={t.id} value={t.name}>
              {t.label}
            </option>
          ))}
        </select>
        <button type="submit">Create sequence</button>
      </form>
      {error && <p className="error">{error}</p>}

      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Object type</th>
            <th>Steps</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {sequences.map((s) => (
            <Fragment key={s.id}>
              <tr className="clickable-row" onClick={() => setExpandedId(expandedId === s.id ? null : s.id)}>
                <td>{s.name}</td>
                <td>{s.objectType}</td>
                <td>{s.steps.length}</td>
                <td>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggle(s);
                    }}
                  >
                    {s.isActive ? "Deactivate" : "Activate"}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      remove(s.id);
                    }}
                  >
                    Delete
                  </button>
                </td>
              </tr>
              {expandedId === s.id && (
                <tr>
                  <td colSpan={4}>
                    <SequenceDetail sequence={s} onChanged={refresh} />
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
          {sequences.length === 0 && (
            <tr>
              <td colSpan={4}>No sequences yet.</td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}

const TASK_TYPE_LABELS: Record<string, string> = { call: "Call", email: "Manual email", todo: "To-do" };

function SequenceDetail({ sequence, onChanged }: { sequence: EmailSequenceDto; onChanged: () => void }) {
  const [stepType, setStepType] = useState<"EMAIL" | "TASK">("EMAIL");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [taskType, setTaskType] = useState<"call" | "email" | "todo">("call");
  const [taskSubject, setTaskSubject] = useState("");
  const [pauseUntilDone, setPauseUntilDone] = useState(false);
  const [delayHours, setDelayHours] = useState("0");
  const [error, setError] = useState<string | null>(null);

  const [records, setRecords] = useState<CrmRecordDto[]>([]);
  const [enrollRecordId, setEnrollRecordId] = useState("");
  const [enrollNotice, setEnrollNotice] = useState<string | null>(null);
  const [templates, setTemplates] = useState<CrmRecordDto[]>([]);
  const [bookingPages, setBookingPages] = useState<BookingPageDto[]>([]);
  const [analytics, setAnalytics] = useState<SequenceAnalyticsDto | null>(null);

  useEffect(() => {
    api.listRecords(sequence.objectType).then(setRecords).catch(() => setRecords([]));
  }, [sequence.objectType]);

  useEffect(() => {
    api.getSequenceAnalytics(sequence.id).then(setAnalytics).catch(() => setAnalytics(null));
  }, [sequence.id]);

  useEffect(() => {
    api
      .listRecords("email_template")
      .then(setTemplates)
      .catch(() => {}); // template prefill is a convenience, not essential - fail silently
  }, []);

  useEffect(() => {
    api
      .listBookingPages()
      .then(setBookingPages)
      .catch(() => {}); // meeting-link picker is a convenience, not essential - fail silently
  }, []);

  function insertTemplate(templateId: string) {
    const template = templates.find((t) => t.id === templateId);
    if (!template) return;
    const templateSubject = template.properties.subject;
    if (typeof templateSubject === "string" && templateSubject) setSubject(templateSubject);
    setBody(String(template.properties.body ?? ""));
  }

  // Bare "mine" resolves at send time to whichever user is actually running
  // the enrollment (see docs/ARCHITECTURE.md -> "Meeting-link merge tag"),
  // not necessarily whoever is editing this step right now.
  function insertMeetingLink(bookingPageId: string) {
    const tag = bookingPageId === "mine" ? "{{meeting_link}}" : `{{meeting_link:${bookingPageId}}}`;
    setBody((current) => (current ? `${current} ${tag}` : tag));
  }

  async function addStep(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const delay = Number(delayHours) || 0;
      await api.addSequenceStep(
        sequence.id,
        stepType === "EMAIL"
          ? { stepType: "EMAIL", subject, body, delayHours: delay }
          : { stepType: "TASK", taskType, taskSubject, pauseUntilDone, delayHours: delay },
      );
      setSubject("");
      setBody("");
      setTaskSubject("");
      setPauseUntilDone(false);
      setDelayHours("0");
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add step");
    }
  }

  async function removeStep(stepId: string) {
    await api.removeSequenceStep(sequence.id, stepId);
    onChanged();
  }

  async function enroll(e: FormEvent) {
    e.preventDefault();
    setEnrollNotice(null);
    setError(null);
    try {
      await api.enrollInSequence(sequence.id, enrollRecordId);
      setEnrollNotice("Enrolled.");
      setEnrollRecordId("");
      api.getSequenceAnalytics(sequence.id).then(setAnalytics).catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to enroll");
    }
  }

  return (
    <div className="sequence-detail">
      <h4>Steps (run in order, delay counted from the previous step)</h4>
      <ol>
        {sequence.steps.map((step) =>
          step.stepType === "TASK" ? (
            <li key={step.id}>
              <strong>
                Task ({TASK_TYPE_LABELS[step.taskType ?? "todo"] ?? step.taskType}): {step.taskSubject}
              </strong>{" "}
              - +{step.delayHours}h
              {step.pauseUntilDone && <div className="nova-hint">Sequence pauses here until this task is marked done.</div>}
              <button type="button" onClick={() => removeStep(step.id)}>
                Remove
              </button>
            </li>
          ) : (
            <li key={step.id}>
              <strong>{step.subject}</strong> - +{step.delayHours}h
              <div className="step-body-preview">{step.body}</div>
              <StepBranchControl sequence={sequence} step={step} onChanged={onChanged} />
              <StepVariantControl sequence={sequence} step={step} onChanged={onChanged} />
              <button type="button" onClick={() => removeStep(step.id)}>
                Remove
              </button>
            </li>
          ),
        )}
        {sequence.steps.length === 0 && <li>No steps yet.</li>}
      </ol>

      <h4>Performance</h4>
      {analytics ? (
        <div className="sequence-analytics">
          <p className="sequence-analytics-summary">
            {analytics.enrollments.total} enrolled - {analytics.enrollments.active} active, {analytics.enrollments.paused} paused,{" "}
            {analytics.enrollments.completed} completed, {analytics.enrollments.replied} replied
          </p>
          {analytics.steps.length > 0 ? (
            <table className="sequence-analytics-table">
              <thead>
                <tr>
                  <th>Email step</th>
                  <th>Sent</th>
                  <th>Open rate</th>
                  <th>Click rate</th>
                </tr>
              </thead>
              <tbody>
                {analytics.steps.map((s) => (
                  <Fragment key={s.stepId}>
                    <tr>
                      <td>{s.subject}</td>
                      <td>{s.sent}</td>
                      <td>{s.openRatePct}%</td>
                      <td>{s.clickRatePct}%</td>
                    </tr>
                    {s.variantTest && (
                      <tr className="sequence-analytics-variant-row">
                        <td colSpan={4}>
                          A/B test vs "{s.variantTest.variantBSubject}" - A: {s.variantTest.a.sent} sent, {s.variantTest.a.openRatePct}% open /{" "}
                          B: {s.variantTest.b.sent} sent, {s.variantTest.b.openRatePct}% open
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="nova-hint">No email steps yet.</p>
          )}
        </div>
      ) : (
        <p className="nova-hint">Loading performance...</p>
      )}

      <h4>Add step</h4>
      <div className="inline-form">
        <label className="button-like-label">
          <input type="radio" checked={stepType === "EMAIL"} onChange={() => setStepType("EMAIL")} /> Email
        </label>
        <label className="button-like-label">
          <input type="radio" checked={stepType === "TASK"} onChange={() => setStepType("TASK")} /> Task
        </label>
      </div>
      <form className="inline-form" onSubmit={addStep}>
        {stepType === "EMAIL" ? (
          <>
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
            <input placeholder="subject ({{property}} ok)" value={subject} onChange={(e) => setSubject(e.target.value)} required />
            <input placeholder="body ({{property}} ok)" value={body} onChange={(e) => setBody(e.target.value)} required />
            {bookingPages.length > 0 && (
              <select defaultValue="" onChange={(e) => insertMeetingLink(e.target.value)}>
                <option value="" disabled>
                  Insert meeting link...
                </option>
                <option value="mine">Sender's default link</option>
                {bookingPages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
          </>
        ) : (
          <>
            <select value={taskType} onChange={(e) => setTaskType(e.target.value as "call" | "email" | "todo")}>
              {Object.entries(TASK_TYPE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <input
              placeholder="task subject ({{property}} ok)"
              value={taskSubject}
              onChange={(e) => setTaskSubject(e.target.value)}
              required
            />
            <label className="checkbox-field">
              <input type="checkbox" checked={pauseUntilDone} onChange={(e) => setPauseUntilDone(e.target.checked)} />
              Pause sequence until this task is marked done
            </label>
          </>
        )}
        <input
          type="number"
          min={0}
          placeholder="delay hours"
          value={delayHours}
          onChange={(e) => setDelayHours(e.target.value)}
        />
        <button type="submit">Add step</button>
      </form>
      {error && <p className="error">{error}</p>}

      <h4>Enroll a {sequence.objectType}</h4>
      <form className="inline-form" onSubmit={enroll}>
        <select value={enrollRecordId} onChange={(e) => setEnrollRecordId(e.target.value)} required>
          <option value="">Select record...</option>
          {records.map((r) => (
            <option key={r.id} value={r.id}>
              {r.primaryLabel ?? r.id}
            </option>
          ))}
        </select>
        <button type="submit" disabled={!enrollRecordId}>
          Enroll
        </button>
      </form>
      {enrollNotice && <p>{enrollNotice}</p>}
    </div>
  );
}

function stepLabel(step: EmailSequenceStepDto): string {
  return step.stepType === "EMAIL" ? step.subject ?? "Untitled email" : step.taskSubject ?? "Untitled task";
}

/**
 * Conditional open-based branching (added 2026-12-16, see
 * docs/ARCHITECTURE.md -> "Conditional open/click branching") - lets an
 * EMAIL step say "if not opened within N hours, skip straight to step X"
 * instead of the normal next step. Only later steps are offered as targets
 * - the API enforces this too (setSequenceStepBranch), this is just so the
 * dropdown doesn't even offer an invalid choice.
 */
function StepBranchControl({
  sequence,
  step,
  onChanged,
}: {
  sequence: EmailSequenceDto;
  step: EmailSequenceStepDto;
  onChanged: () => void;
}) {
  const laterSteps = sequence.steps.filter((s) => s.order > step.order);
  const [targetStepId, setTargetStepId] = useState(step.branchIfNotOpenedStepId ?? "");
  const [afterHours, setAfterHours] = useState(String(step.branchAfterHours ?? 72));
  const [error, setError] = useState<string | null>(null);

  if (laterSteps.length === 0 && !step.branchIfNotOpenedStepId) return null;

  async function save() {
    setError(null);
    try {
      await api.setSequenceStepBranch(sequence.id, step.id, {
        branchAfterHours: Number(afterHours) || 1,
        branchIfNotOpenedStepId: targetStepId,
      });
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to set branch");
    }
  }

  async function clear() {
    setError(null);
    try {
      await api.setSequenceStepBranch(sequence.id, step.id, null);
      setTargetStepId("");
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to clear branch");
    }
  }

  return (
    <div className="step-branch-control">
      {step.branchIfNotOpenedStepId ? (
        <p className="nova-hint">
          Not opened within {step.branchAfterHours}h -&gt; skip to "
          {stepLabel(sequence.steps.find((s) => s.id === step.branchIfNotOpenedStepId) ?? step)}"{" "}
          <button type="button" onClick={clear}>
            Clear branch
          </button>
        </p>
      ) : (
        <div className="inline-form">
          <select value={targetStepId} onChange={(e) => setTargetStepId(e.target.value)}>
            <option value="">If not opened, branch to...</option>
            {laterSteps.map((s) => (
              <option key={s.id} value={s.id}>
                {stepLabel(s)}
              </option>
            ))}
          </select>
          <input
            type="number"
            min={1}
            value={afterHours}
            onChange={(e) => setAfterHours(e.target.value)}
            disabled={!targetStepId}
          />
          <span className="nova-hint">hours</span>
          <button type="button" disabled={!targetStepId} onClick={save}>
            Set branch
          </button>
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

/**
 * Lightweight A/B testing (added 2026-12-16, see docs/ARCHITECTURE.md ->
 * "Lightweight sequence step A/B testing") - lets an EMAIL step split
 * enrollments 50/50 between its own subject/body ("A") and an alternate
 * ("B"). No significance testing or winner auto-selection - the per-variant
 * sent/open/click numbers (see the analytics table above) are the whole
 * feature; the user reads them and decides.
 */
function StepVariantControl({
  sequence,
  step,
  onChanged,
}: {
  sequence: EmailSequenceDto;
  step: EmailSequenceStepDto;
  onChanged: () => void;
}) {
  const hasTest = Boolean(step.variantBSubject && step.variantBBody);
  const [subject, setSubject] = useState(step.variantBSubject ?? "");
  const [body, setBody] = useState(step.variantBBody ?? "");
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setError(null);
    try {
      await api.setSequenceStepVariant(sequence.id, step.id, { subject, body });
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to set variant B");
    }
  }

  async function clear() {
    setError(null);
    try {
      await api.setSequenceStepVariant(sequence.id, step.id, null);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to clear variant B");
    }
  }

  return (
    <div className="step-variant-control">
      {hasTest ? (
        <p className="nova-hint">
          A/B testing variant B subject "{step.variantBSubject}"{" "}
          <button type="button" onClick={clear}>
            Clear test
          </button>
        </p>
      ) : (
        <details>
          <summary className="nova-hint">Add an A/B test variant...</summary>
          <div className="inline-form">
            <input placeholder="Variant B subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
            <textarea placeholder="Variant B body" value={body} onChange={(e) => setBody(e.target.value)} />
            <button type="button" disabled={!subject || !body} onClick={save}>
              Set variant test
            </button>
          </div>
        </details>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
