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
      await api.createPlaybook({ title, objectTypeName: objectTypeName || undefined, body });
      setTitle("");
      setObjectTypeName("");
      setBody("");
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
        <select value={objectTypeName} onChange={(e) => setObjectTypeName(e.target.value)}>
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
        <button type="submit">Create playbook</button>
      </form>

      <div className="playbook-list">
        {playbooks.map((p) => (
          <div key={p.id} className="playbook-card">
            <strong>{p.title}</strong>
            {p.objectTypeName && <span> &middot; {p.objectTypeName}</span>}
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
