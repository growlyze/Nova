import { useEffect, useState } from "react";
import { api, type SocialPlatform, type SocialPostDto } from "./api.js";

const PLATFORMS: SocialPlatform[] = ["FACEBOOK", "LINKEDIN", "TWITTER"];

export function SocialPosts() {
  const [posts, setPosts] = useState<SocialPostDto[]>([]);
  const [platform, setPlatform] = useState<SocialPlatform>("FACEBOOK");
  const [content, setContent] = useState("");
  const [scheduleFor, setScheduleFor] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  function refresh() {
    api.listSocialPosts().then(setPosts).catch((err) => setError(err instanceof Error ? err.message : "Failed to load"));
  }
  useEffect(refresh, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.createSocialPost(platform, content);
      setContent("");
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create post");
    }
  }

  async function schedule(postId: string) {
    const when = scheduleFor[postId];
    if (!when) return;
    await api.scheduleSocialPost(postId, new Date(when).toISOString());
    refresh();
  }

  async function remove(postId: string) {
    await api.deleteSocialPost(postId);
    refresh();
  }

  return (
    <section>
      <h2>Social posts</h2>
      <p className="nova-hint">
        Connect a platform under Marketplace first. Publishing itself is still being built - a scheduled post will show
        a clear error until that's finished, rather than silently vanishing.
      </p>
      {error && <p className="error">{error}</p>}

      <form onSubmit={create} className="inline-form" style={{ flexWrap: "wrap" }}>
        <select value={platform} onChange={(e) => setPlatform(e.target.value as SocialPlatform)}>
          {PLATFORMS.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
        <input placeholder="Post content" value={content} onChange={(e) => setContent(e.target.value)} required style={{ flex: 1 }} />
        <button type="submit">Create draft</button>
      </form>

      <table>
        <thead>
          <tr>
            <th>Platform</th>
            <th>Content</th>
            <th>Status</th>
            <th>Scheduled for</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {posts.map((p) => (
            <tr key={p.id}>
              <td>{p.platform}</td>
              <td>{p.content}</td>
              <td>
                {p.status}
                {p.error && <div className="error">{p.error}</div>}
              </td>
              <td>
                {p.status === "DRAFT" ? (
                  <>
                    <input
                      type="datetime-local"
                      value={scheduleFor[p.id] ?? ""}
                      onChange={(e) => setScheduleFor((s) => ({ ...s, [p.id]: e.target.value }))}
                    />
                    <button type="button" onClick={() => schedule(p.id)}>
                      Schedule
                    </button>
                  </>
                ) : (
                  new Date(p.scheduledAt).toLocaleString()
                )}
              </td>
              <td>
                <button type="button" onClick={() => remove(p.id)}>
                  Delete
                </button>
              </td>
            </tr>
          ))}
          {posts.length === 0 && (
            <tr>
              <td colSpan={5}>No social posts yet.</td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}
