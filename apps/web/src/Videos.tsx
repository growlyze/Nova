import { useEffect, useState } from "react";
import { api, type VideoAnalyticsDto, type VideoDto } from "./api.js";
import { ShareWithContact } from "./ShareWithContact.js";

export function Videos() {
  const [videos, setVideos] = useState<VideoDto[]>([]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [embedUrl, setEmbedUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [analytics, setAnalytics] = useState<VideoAnalyticsDto | null>(null);
  const [uploading, setUploading] = useState(false);

  function refresh() {
    api.listVideos().then(setVideos).catch((err) => setError(err instanceof Error ? err.message : "Failed to load"));
  }
  useEffect(refresh, []);

  async function uploadAndFill(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const { url } = await api.uploadFile(file);
      setEmbedUrl(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to upload file");
    } finally {
      setUploading(false);
    }
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.createVideo({ title, description: description || undefined, embedUrl });
      setTitle("");
      setDescription("");
      setEmbedUrl("");
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add video");
    }
  }

  async function toggleAnalytics(video: VideoDto) {
    if (expandedId === video.id) {
      setExpandedId(null);
      setAnalytics(null);
      return;
    }
    setExpandedId(video.id);
    setAnalytics(await api.getVideoAnalytics(video.id));
  }

  async function remove(id: string) {
    await api.deleteVideo(id);
    if (expandedId === id) setExpandedId(null);
    refresh();
  }

  return (
    <section>
      <h2>Videos</h2>
      <p className="nova-hint">
        Upload a video file directly, or embed one hosted elsewhere - use the platform's real EMBED url (e.g.
        youtube.com/embed/xxx, player.vimeo.com/video/xxx), not its regular watch/share page.
      </p>
      {error && <p className="error">{error}</p>}

      <form onSubmit={create} className="inline-form" style={{ flexWrap: "wrap" }}>
        <input placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} required />
        <input placeholder="Description (optional)" value={description} onChange={(e) => setDescription(e.target.value)} />
        <input
          placeholder="https://www.youtube.com/embed/... or upload a file"
          value={embedUrl}
          onChange={(e) => setEmbedUrl(e.target.value)}
          required
          style={{ flex: 1 }}
        />
        <label className="button-like-label">
          {uploading ? "Uploading..." : "Upload a video"}
          <input type="file" accept="video/*" onChange={uploadAndFill} disabled={uploading} hidden />
        </label>
        <button type="submit">Add video</button>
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
          {videos.map((v) => (
            <tr key={v.id}>
              <td>{v.title}</td>
              <td>
                <a href={v.publicUrl} target="_blank" rel="noreferrer">
                  {v.publicUrl}
                </a>
              </td>
              <td>
                <button type="button" onClick={() => toggleAnalytics(v)}>
                  {expandedId === v.id ? "Hide views" : "Views"}
                </button>
                <button type="button" onClick={() => remove(v.id)}>
                  Delete
                </button>
              </td>
            </tr>
          ))}
          {videos.length === 0 && (
            <tr>
              <td colSpan={3}>No videos yet.</td>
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
          <ShareWithContact itemId={expandedId} listShares={api.listVideoShares} createShare={api.createVideoShare} />
        </>
      )}
    </section>
  );
}
