import { useEffect, useState, type FormEvent } from "react";
import { api, type EmailBlastDto, type ListDto } from "./api.js";

export function EmailBlasts() {
  const [blasts, setBlasts] = useState<EmailBlastDto[]>([]);
  const [lists, setLists] = useState<ListDto[]>([]);
  const [listId, setListId] = useState("");
  const [name, setName] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function refresh() {
    try {
      const [b, l] = await Promise.all([api.listEmailBlasts(), api.listLists()]);
      setBlasts(b);
      setLists(l);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load email blasts");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function create(e: FormEvent) {
    e.preventDefault();
    try {
      await api.createEmailBlast({ listId, name, subject, body });
      setName("");
      setSubject("");
      setBody("");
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
        <input placeholder="Internal name" value={name} onChange={(e) => setName(e.target.value)} required />
        <input placeholder="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} required />
        <input placeholder="Body" value={body} onChange={(e) => setBody(e.target.value)} required />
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
            <tr key={b.id}>
              <td>{b.name}</td>
              <td>{b.list.name}</td>
              <td>{b.status}</td>
              <td>{b.recipientCount ?? "-"}</td>
              <td>
                {b.status === "draft" && (
                  <button type="button" onClick={() => send(b.id)}>
                    Send now
                  </button>
                )}
                <button type="button" onClick={() => remove(b.id)}>
                  Delete
                </button>
              </td>
            </tr>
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
