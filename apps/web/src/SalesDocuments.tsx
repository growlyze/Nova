import { useEffect, useState } from "react";
import { api, type SalesDocumentAnalyticsDto, type SalesDocumentDto } from "./api.js";
import { ShareWithContact } from "./ShareWithContact.js";

export function SalesDocuments() {
  const [docs, setDocs] = useState<SalesDocumentDto[]>([]);
  const [title, setTitle] = useState("");
  const [fileUrl, setFileUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [analytics, setAnalytics] = useState<SalesDocumentAnalyticsDto | null>(null);
  const [uploading, setUploading] = useState(false);

  function refresh() {
    api.listSalesDocuments().then(setDocs).catch((err) => setError(err instanceof Error ? err.message : "Failed to load"));
  }
  useEffect(refresh, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.createSalesDocument({ title, fileUrl });
      setTitle("");
      setFileUrl("");
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create document");
    }
  }

  async function uploadAndFill(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const { url } = await api.uploadFile(file);
      setFileUrl(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to upload file");
    } finally {
      setUploading(false);
    }
  }

  async function toggleAnalytics(doc: SalesDocumentDto) {
    if (expandedId === doc.id) {
      setExpandedId(null);
      setAnalytics(null);
      return;
    }
    setExpandedId(doc.id);
    setAnalytics(await api.getSalesDocumentAnalytics(doc.id));
  }

  async function remove(id: string) {
    await api.deleteSalesDocument(id);
    if (expandedId === id) setExpandedId(null);
    refresh();
  }

  return (
    <section>
      <h2>Sales documents</h2>
      <p className="nova-hint">
        Upload a file, or share one already hosted elsewhere (Google Drive, Dropbox, ...), via a trackable Nova link -
        every open is logged.
      </p>
      {error && <p className="error">{error}</p>}

      <form onSubmit={create} className="inline-form">
        <input placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} required />
        <input
          placeholder="https://drive.google.com/file/d/.../preview or upload a file"
          value={fileUrl}
          onChange={(e) => setFileUrl(e.target.value)}
          required
          style={{ flex: 1 }}
        />
        <label className="button-like-label">
          {uploading ? "Uploading..." : "Upload a file"}
          <input type="file" onChange={uploadAndFill} disabled={uploading} hidden />
        </label>
        <button type="submit">Share document</button>
      </form>

      <table>
        <thead>
          <tr>
            <th>Title</th>
            <th>Trackable link</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {docs.map((d) => (
            <tr key={d.id}>
              <td>{d.title}</td>
              <td>
                <a href={d.publicUrl} target="_blank" rel="noreferrer">
                  {d.publicUrl}
                </a>
              </td>
              <td>
                <button type="button" onClick={() => toggleAnalytics(d)}>
                  {expandedId === d.id ? "Hide views" : "Views"}
                </button>
                <button type="button" onClick={() => remove(d.id)}>
                  Delete
                </button>
              </td>
            </tr>
          ))}
          {docs.length === 0 && (
            <tr>
              <td colSpan={3}>No documents shared yet.</td>
            </tr>
          )}
        </tbody>
      </table>

      {analytics && expandedId && (
        <>
          <div className="object-type-card">
            <strong>{analytics.totalViews} total views</strong>
            <ul>
              {analytics.views.map((v) => (
                <li key={v.id}>
                  {new Date(v.createdAt).toLocaleString()} {v.referrer ? `(from ${v.referrer})` : ""}
                </li>
              ))}
            </ul>
          </div>
          <ShareWithContact itemId={expandedId} listShares={api.listDocumentShares} createShare={api.createDocumentShare} />
        </>
      )}
    </section>
  );
}
