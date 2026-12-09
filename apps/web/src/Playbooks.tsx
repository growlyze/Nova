import { useEffect, useState } from "react";
import { api, type PlaybookDto } from "./api.js";
import { useObjectTypes } from "./objectTypesContext.js";

export function Playbooks() {
  const { objectTypes } = useObjectTypes();
  const [playbooks, setPlaybooks] = useState<PlaybookDto[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [objectTypeName, setObjectTypeName] = useState("");
  const [body, setBody] = useState("");
  const [fields, setFields] = useState<string[]>([]);

  const selectedType = objectTypes.find((t) => t.name === objectTypeName);

  function toggleField(propertyName: string, checked: boolean) {
    setFields((prev) => (checked ? [...prev, propertyName] : prev.filter((f) => f !== propertyName)));
  }

  async function refresh() {
    try {
      setPlaybooks(await api.listPlaybooks());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load playbooks");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.createPlaybook({ title, objectTypeName: objectTypeName || undefined, body, fields });
      setTitle("");
      setObjectTypeName("");
      setBody("");
      setFields([]);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create playbook");
    }
  }

  async function remove(id: string) {
    await api.deletePlaybook(id);
    await refresh();
  }

  return (
    <section>
      <h2>Playbooks</h2>
      <p className="nova-hint">Scripts and call guides reps reference, optionally tied to one object type.</p>
      {error && <p className="error">{error}</p>}

      <h3>New playbook</h3>
      <form onSubmit={create} className="inline-form" style={{ flexWrap: "wrap" }}>
        <input placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} required />
        <select
          value={objectTypeName}
          onChange={(e) => {
            setObjectTypeName(e.target.value);
            setFields([]);
          }}
        >
          <option value="">General (not tied to an object type)</option>
          {objectTypes.map((t) => (
            <option key={t.id} value={t.name}>
              {t.label}
            </option>
          ))}
        </select>
        <textarea
          placeholder="Playbook content..."
          value={body}
          onChange={(e) => setBody(e.target.value)}
          required
          style={{ width: "100%", minHeight: "6rem" }}
        />
        {selectedType && (
          <div className="playbook-fields-picker">
            <span className="nova-hint">
              Fillable fields - shown as a mini form when a rep opens this playbook on a {selectedType.label.toLowerCase()} record,
              saved straight to the record:
            </span>
            {selectedType.properties.map((p) => (
              <label key={p.id} className="checkbox-field">
                <input type="checkbox" checked={fields.includes(p.name)} onChange={(e) => toggleField(p.name, e.target.checked)} />
                {p.label}
              </label>
            ))}
          </div>
        )}
        <button type="submit">Create playbook</button>
      </form>

      <div className="playbook-list">
        {playbooks.map((p) => (
          <div key={p.id} className="playbook-card">
            <strong>{p.title}</strong>
            {p.objectTypeName && <span> &middot; {p.objectTypeName}</span>}
            <span className="nova-hint"> &middot; used {p.usageCount} time{p.usageCount === 1 ? "" : "s"}</span>
            <pre>{p.body}</pre>
            <button type="button" onClick={() => remove(p.id)}>
              Delete
            </button>
          </div>
        ))}
        {playbooks.length === 0 && <p>No playbooks yet.</p>}
      </div>
    </section>
  );
}
