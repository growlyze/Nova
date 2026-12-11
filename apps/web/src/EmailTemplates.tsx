import { useEffect, useState, type FormEvent } from "react";
import { api, type CrmRecordDto } from "./api.js";

/**
 * Reusable email templates (added 2026-12-11) - distinct from Snippets
 * (canned_reply): a template carries its own subject and is meant to be
 * picked from EmailComposer/EmailBlasts/Sequences, not just pasted into a
 * reply body being composed. Same generic-object-type/CRUD pattern as
 * HelpDesk.tsx's CannedReplies manager - no dedicated API routes, just
 * `/records/email_template` underneath. Deliberately its own small
 * management page (rather than the generic ObjectWorkspace UI) so it gets
 * a nav entry under Marketing next to Email blasts, same reasoning as why
 * canned_reply isn't just left to the generic "Custom objects" nav group
 * (see navGroups.ts -> KNOWN_OBJECT_TYPES).
 */
export function EmailTemplates() {
  const [templates, setTemplates] = useState<CrmRecordDto[]>([]);
  const [name, setName] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [category, setCategory] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      setTemplates(await api.listRecords("email_template"));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load email templates");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function create(e: FormEvent) {
    e.preventDefault();
    try {
      await api.createRecord("email_template", { name, subject, body, ...(category ? { category } : {}) });
      setName("");
      setSubject("");
      setBody("");
      setCategory("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create email template");
    }
  }

  async function remove(id: string) {
    await api.deleteRecord("email_template", id);
    refresh();
  }

  return (
    <div>
      <h2>Email templates</h2>
      <p className="nova-hint">
        Reusable email subject/body pairs, pickable from the one-off composer, email blasts, and sequence steps.
        Supports the same <code>{"{{property_name}}"}</code> merge-field placeholders as those do.
      </p>

      <h3>New template</h3>
      <form className="inline-form" onSubmit={create}>
        <input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} required />
        <input placeholder="Category (optional)" value={category} onChange={(e) => setCategory(e.target.value)} />
        <input placeholder="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
        <input placeholder="Body ({{property}} ok)" value={body} onChange={(e) => setBody(e.target.value)} required />
        <button type="submit">Create</button>
      </form>
      {error && <p className="error">{error}</p>}

      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Category</th>
            <th>Subject</th>
            <th>Body</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {templates.map((t) => (
            <tr key={t.id}>
              <td>{String(t.properties.name ?? "")}</td>
              <td>{String(t.properties.category ?? "")}</td>
              <td>{String(t.properties.subject ?? "")}</td>
              <td>{String(t.properties.body ?? "")}</td>
              <td>
                <button type="button" onClick={() => remove(t.id)}>
                  Remove
                </button>
              </td>
            </tr>
          ))}
          {templates.length === 0 && (
            <tr>
              <td colSpan={5}>No email templates yet.</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
