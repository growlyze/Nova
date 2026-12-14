import { useEffect, useState, type FormEvent } from "react";
import { api, type FormAnalyticsDto, type LeadFormDisplayType, type LeadFormDto, type LeadFormTriggerConfig } from "./api.js";
import { useObjectTypes } from "./objectTypesContext.js";

function FormAnalytics({ formId }: { formId: string }) {
  const [analytics, setAnalytics] = useState<FormAnalyticsDto | null>(null);

  useEffect(() => {
    api.getFormAnalytics(formId).then(setAnalytics).catch(() => setAnalytics(null));
  }, [formId]);

  if (!analytics) return null;
  if (analytics.totalViews === 0 && analytics.totalSubmissions === 0) return null;

  return (
    <p className="nova-hint">
      {analytics.totalViews} views &middot; {analytics.totalSubmissions} submissions &middot;{" "}
      {(analytics.conversionRate * 100).toFixed(1)}% conversion rate
    </p>
  );
}

type TriggerType = "immediate" | "time_delay" | "scroll_percent" | "exit_intent";

function triggerConfigFrom(type: TriggerType, delaySeconds: number, percent: number): LeadFormTriggerConfig | undefined {
  if (type === "time_delay") return { trigger: "time_delay", delaySeconds };
  if (type === "scroll_percent") return { trigger: "scroll_percent", percent };
  if (type === "exit_intent") return { trigger: "exit_intent" };
  return undefined;
}

/**
 * Pop-up/slide-in display rules (added 2026-12-14, see
 * docs/ARCHITECTURE.md -> "Pop-up/slide-in lead-capture forms with
 * display rules") - shared by both the "New form" creation controls and
 * each existing form's inline "Display" editor below.
 */
function DisplayRulesFields({
  displayType,
  setDisplayType,
  triggerType,
  setTriggerType,
  delaySeconds,
  setDelaySeconds,
  percent,
  setPercent,
}: {
  displayType: LeadFormDisplayType;
  setDisplayType: (v: LeadFormDisplayType) => void;
  triggerType: TriggerType;
  setTriggerType: (v: TriggerType) => void;
  delaySeconds: number;
  setDelaySeconds: (v: number) => void;
  percent: number;
  setPercent: (v: number) => void;
}) {
  return (
    <>
      <select value={displayType} onChange={(e) => setDisplayType(e.target.value as LeadFormDisplayType)}>
        <option value="inline">Inline (always visible)</option>
        <option value="popup">Pop-up (centered overlay)</option>
        <option value="slide_in">Slide-in (bottom corner)</option>
        <option value="banner">Banner (bottom bar)</option>
      </select>
      {displayType !== "inline" && (
        <>
          <select value={triggerType} onChange={(e) => setTriggerType(e.target.value as TriggerType)}>
            <option value="immediate">Show immediately</option>
            <option value="time_delay">After a time delay</option>
            <option value="scroll_percent">After scrolling</option>
            <option value="exit_intent">On exit intent</option>
          </select>
          {triggerType === "time_delay" && (
            <input
              type="number"
              min={1}
              placeholder="Seconds"
              value={delaySeconds}
              onChange={(e) => setDelaySeconds(Number(e.target.value))}
            />
          )}
          {triggerType === "scroll_percent" && (
            <input
              type="number"
              min={1}
              max={100}
              placeholder="Scroll %"
              value={percent}
              onChange={(e) => setPercent(Number(e.target.value))}
            />
          )}
        </>
      )}
    </>
  );
}

function FormDisplayEditor({ form, onSaved }: { form: LeadFormDto; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [displayType, setDisplayType] = useState<LeadFormDisplayType>(form.displayType);
  const [triggerType, setTriggerType] = useState<TriggerType>((form.triggerConfig?.trigger as TriggerType) ?? "immediate");
  const [delaySeconds, setDelaySeconds] = useState(form.triggerConfig?.trigger === "time_delay" ? form.triggerConfig.delaySeconds : 5);
  const [percent, setPercent] = useState(form.triggerConfig?.trigger === "scroll_percent" ? form.triggerConfig.percent : 50);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    try {
      await api.updateLeadFormDisplay(form.id, {
        displayType,
        triggerConfig: triggerConfigFrom(triggerType, delaySeconds, percent) ?? null,
      });
      setEditing(false);
      setError(null);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update display rules");
    }
  }

  if (!editing) {
    return (
      <p className="nova-hint">
        Display: {form.displayType}{" "}
        <button type="button" onClick={() => setEditing(true)}>
          Change
        </button>
      </p>
    );
  }

  return (
    <div className="inline-form">
      <DisplayRulesFields
        displayType={displayType}
        setDisplayType={setDisplayType}
        triggerType={triggerType}
        setTriggerType={setTriggerType}
        delaySeconds={delaySeconds}
        setDelaySeconds={setDelaySeconds}
        percent={percent}
        setPercent={setPercent}
      />
      <button type="button" onClick={save}>
        Save
      </button>
      <button type="button" onClick={() => setEditing(false)}>
        Cancel
      </button>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

export function Forms() {
  const { objectTypes } = useObjectTypes();
  const [forms, setForms] = useState<LeadFormDto[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [objectTypeName, setObjectTypeName] = useState("");
  const [fieldNames, setFieldNames] = useState<Set<string>>(new Set());
  const [successMessage, setSuccessMessage] = useState("");
  const [displayType, setDisplayType] = useState<LeadFormDisplayType>("inline");
  const [triggerType, setTriggerType] = useState<TriggerType>("immediate");
  const [delaySeconds, setDelaySeconds] = useState(5);
  const [percent, setPercent] = useState(50);

  async function refresh() {
    try {
      setForms(await api.listLeadForms());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load forms");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  function toggleField(name: string) {
    setFieldNames((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.createLeadForm({
        name,
        objectType: objectTypeName,
        fieldNames: Array.from(fieldNames),
        successMessage: successMessage || undefined,
        displayType,
        triggerConfig: triggerConfigFrom(triggerType, delaySeconds, percent),
      });
      setName("");
      setObjectTypeName("");
      setFieldNames(new Set());
      setSuccessMessage("");
      setDisplayType("inline");
      setTriggerType("immediate");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create form");
    }
  }

  async function remove(formId: string) {
    await api.deleteLeadForm(formId);
    refresh();
  }

  const currentProperties = objectTypes.find((t) => t.name === objectTypeName)?.properties ?? [];

  return (
    <section>
      <h2>Lead-capture forms</h2>
      <p>
        Each form is a plain, embeddable HTML page. Drop it into any website inline via an <code>&lt;iframe&gt;</code>, or
        as a pop-up/slide-in/banner that appears based on a trigger you choose. A submission creates a real record through
        the same path every other write uses, no code required on your site.
      </p>

      <h3>New form</h3>
      <form className="inline-form" onSubmit={create}>
        <input placeholder="Form name" value={name} onChange={(e) => setName(e.target.value)} required />
        <select
          value={objectTypeName}
          onChange={(e) => {
            setObjectTypeName(e.target.value);
            setFieldNames(new Set());
          }}
          required
        >
          <option value="">Object type...</option>
          {objectTypes.map((t) => (
            <option key={t.id} value={t.name}>
              {t.label}
            </option>
          ))}
        </select>
        {currentProperties.map((p) => (
          <label key={p.id} className="checkbox-field">
            <input type="checkbox" checked={fieldNames.has(p.name)} onChange={() => toggleField(p.name)} />
            {p.label}
          </label>
        ))}
        <input
          placeholder="Success message (optional)"
          value={successMessage}
          onChange={(e) => setSuccessMessage(e.target.value)}
        />
        <DisplayRulesFields
          displayType={displayType}
          setDisplayType={setDisplayType}
          triggerType={triggerType}
          setTriggerType={setTriggerType}
          delaySeconds={delaySeconds}
          setDelaySeconds={setDelaySeconds}
          percent={percent}
          setPercent={setPercent}
        />
        <button type="submit" disabled={!objectTypeName || fieldNames.size === 0}>
          Create form
        </button>
      </form>
      {error && <p className="error">{error}</p>}

      <h3>Your forms</h3>
      {forms.map((f) => (
        <div key={f.id} className="object-type-card">
          <strong>
            {f.name} <span className="property-type">({f.objectType.label})</span>
          </strong>
          <FormAnalytics formId={f.id} />
          <FormDisplayEditor form={f} onSaved={refresh} />
          <p>
            <a href={f.embedUrl} target="_blank" rel="noreferrer">
              Preview
            </a>{" "}
            &middot;{" "}
            <button type="button" onClick={() => remove(f.id)}>
              Delete
            </button>
          </p>
          {f.displayType === "inline" ? (
            <label>
              Embed snippet
              <textarea
                readOnly
                rows={2}
                className="embed-snippet"
                value={`<iframe src="${f.embedUrl}" width="100%" height="480" frameborder="0"></iframe>`}
                onClick={(e) => (e.target as HTMLTextAreaElement).select()}
              />
            </label>
          ) : (
            <label>
              Widget script (drop right before <code>&lt;/body&gt;</code>)
              <textarea
                readOnly
                rows={2}
                className="embed-snippet"
                value={`<script src="${f.widgetUrl}"></script>`}
                onClick={(e) => (e.target as HTMLTextAreaElement).select()}
              />
            </label>
          )}
        </div>
      ))}
      {forms.length === 0 && <p>No forms yet.</p>}
    </section>
  );
}
