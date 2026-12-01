import { useEffect, useState, type FormEvent } from "react";
import { api, type KnowledgeBaseArticleDto } from "./api.js";

export function KnowledgeBase() {
  const [articles, setArticles] = useState<KnowledgeBaseArticleDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [newSlug, setNewSlug] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);

  async function refresh() {
    try {
      setArticles(await api.listKbArticles());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load articles");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  const selected = articles.find((a) => a.id === selectedId) ?? null;

  function select(article: KnowledgeBaseArticleDto) {
    setSelectedId(article.id);
    setBody(article.body);
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    try {
      const article = await api.createKbArticle(newSlug, newTitle);
      setNewSlug("");
      setNewTitle("");
      await refresh();
      select(article);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create article");
    }
  }

  async function saveBody() {
    if (!selected) return;
    setBusy(true);
    try {
      const updated = await api.updateKbArticle(selected.id, { body });
      await refresh();
      setSelectedId(updated.id);
      setBody(updated.body);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save article");
    } finally {
      setBusy(false);
    }
  }

  async function togglePublish() {
    if (!selected) return;
    setBusy(true);
    try {
      await api.setKbArticleStatus(selected.id, selected.status === "PUBLISHED" ? "DRAFT" : "PUBLISHED");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to change publish status");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <h2>Knowledge base</h2>
      <p>Plain-text articles (blank line = new paragraph) - no rich-text editor yet. Published articles are searchable at your public help center.</p>
      {error && <p className="error">{error}</p>}

      <form className="inline-form" onSubmit={create}>
        <input placeholder="slug (e.g. getting-started)" value={newSlug} onChange={(e) => setNewSlug(e.target.value)} required />
        <input placeholder="Article title" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} required />
        <button type="submit">Create article</button>
      </form>

      <table>
        <thead>
          <tr>
            <th>Title</th>
            <th>Slug</th>
            <th>Status</th>
            <th>Link</th>
          </tr>
        </thead>
        <tbody>
          {articles.map((a) => (
            <tr key={a.id} className="clickable-row" onClick={() => select(a)}>
              <td>{a.title}</td>
              <td>{a.slug}</td>
              <td>{a.status}</td>
              <td>
                {a.status === "PUBLISHED" && (
                  <a href={a.publicUrl} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                    view
                  </a>
                )}
              </td>
            </tr>
          ))}
          {articles.length === 0 && (
            <tr>
              <td colSpan={4}>No articles yet.</td>
            </tr>
          )}
        </tbody>
      </table>

      {selected && (
        <div className="object-type-card">
          <strong>
            Editing: {selected.title} ({selected.status})
          </strong>
          <textarea
            rows={10}
            style={{ width: "100%" }}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Article body - leave a blank line between paragraphs"
          />
          <div className="inline-form">
            <button type="button" onClick={saveBody} disabled={busy}>
              Save content
            </button>
            <button type="button" onClick={togglePublish} disabled={busy}>
              {selected.status === "PUBLISHED" ? "Unpublish" : "Publish"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
