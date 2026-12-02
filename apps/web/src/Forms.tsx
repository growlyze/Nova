import { useEffect, useState, type FormEvent } from "react";
import { api, type FormAnalyticsDto, type LeadFormDto } from "./api.js";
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

export function Forms() {
  const { objectTypes } = useObjectTypes();
  const [forms, setForms] = useState<LeadFormDto[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [objectTypeName, setObjectTypeName] = useState("");
  const [fieldNames, setFieldNames] = useState<Set<string>>(new Set());
  const [successMessage, setSuccessMessage] = useState("");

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
      });
      setName("");
      setObjectTypeName("");
      setFieldNames(new Set());
      setSuccessMessage("");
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
        Each form is a plain, embeddable HTML page - drop the embed snippet into any website via an{" "}
        <code>&lt;iframe&gt;</code>. A submission creates a real record through the same path every other write
        uses, no code required on your site.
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
          <p>
            <a href={f.embedUrl} target="_blank" rel="noreferrer">
              Preview
            </a>{" "}
            &middot;{" "}
            <button type="button" onClick={() => remove(f.id)}>
              Delete
            </button>
          </p>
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
        </div>
      ))}
      {forms.length === 0 && <p>No forms yet.</p>}
    </section>
  );
}
