import { useEffect, useState } from "react";
import { api, type BlogPostDto, type LeadFormDto, type PageBlockDto, type VideoDto } from "./api.js";
import { useSession } from "./session.js";
import { BlockList } from "./BlockList.js";
import { computeSeoRecommendations } from "./seoRecommendations.js";

function SeoPanel({ title, blocks }: { title: string; blocks: PageBlockDto[] }) {
  const recommendations = computeSeoRecommendations({ title, metaDescription: undefined, blocks });

  if (recommendations.length === 0) {
    return <p className="seo-item-ok">SEO looks good - no recommendations.</p>;
  }

  return (
    <div className="seo-panel">
      {recommendations.map((r, i) => (
        <p key={i} className={`seo-item seo-item-${r.severity}`}>
          {r.message}
        </p>
      ))}
    </div>
  );
}

export function Blog() {
  const { me } = useSession();
  const [posts, setPosts] = useState<BlogPostDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [newSlug, setNewSlug] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [blocks, setBlocks] = useState<PageBlockDto[]>([]);
  const [authorName, setAuthorName] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [scheduleInput, setScheduleInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [forms, setForms] = useState<LeadFormDto[]>([]);
  const [videos, setVideos] = useState<VideoDto[]>([]);

  async function refresh() {
    try {
      setPosts(await api.listBlogPosts());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load blog posts");
    }
  }

  useEffect(() => {
    refresh();
    api.listLeadForms().then(setForms).catch(() => setForms([]));
    api.listVideos().then(setVideos).catch(() => setVideos([]));
  }, []);

  const selected = posts.find((p) => p.id === selectedId) ?? null;

  function selectPost(post: BlogPostDto) {
    setSelectedId(post.id);
    setBlocks(post.blocks);
    setAuthorName(post.authorName ?? "");
    setTagsInput(post.tags.join(", "));
  }

  async function createPost(e: React.FormEvent) {
    e.preventDefault();
    try {
      const post = await api.createBlogPost({ slug: newSlug, title: newTitle });
      setNewSlug("");
      setNewTitle("");
      await refresh();
      selectPost(post);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create post");
    }
  }

  async function saveMeta() {
    if (!selected) return;
    try {
      const tags = tagsInput
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      await api.updateBlogPostMeta(selected.id, { authorName: authorName || null, tags });
      await refresh();
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save details");
    }
  }

  async function saveBlocks() {
    if (!selected) return;
    setBusy(true);
    try {
      const updated = await api.updateBlogPostBlocks(selected.id, blocks);
      await refresh();
      setSelectedId(updated.id);
      setBlocks(updated.blocks);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save blocks");
    } finally {
      setBusy(false);
    }
  }

  async function togglePublish() {
    if (!selected) return;
    setBusy(true);
    try {
      await api.setBlogPostStatus(selected.id, selected.status === "PUBLISHED" ? "DRAFT" : "PUBLISHED");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to change publish status");
    } finally {
      setBusy(false);
    }
  }

  async function schedulePost() {
    if (!selected || !scheduleInput) return;
    setBusy(true);
    try {
      await api.scheduleBlogPost(selected.id, new Date(scheduleInput).toISOString());
      setScheduleInput("");
      await refresh();
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to schedule post");
    } finally {
      setBusy(false);
    }
  }

  async function cancelSchedule() {
    if (!selected) return;
    setBusy(true);
    try {
      await api.scheduleBlogPost(selected.id, null);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to cancel schedule");
    } finally {
      setBusy(false);
    }
  }

  async function remove(postId: string) {
    if (!window.confirm("Delete this blog post?")) return;
    await api.deleteBlogPost(postId);
    if (selectedId === postId) setSelectedId(null);
    await refresh();
  }

  return (
    <section>
      <h2>Blog</h2>
      <p>
        <a href={`${window.location.origin}/public/blog/${me.tenantSlug}`} target="_blank" rel="noreferrer">
          View blog
        </a>{" "}
        &middot;{" "}
        <a href={`${window.location.origin}/public/blog/${me.tenantSlug}/rss`} target="_blank" rel="noreferrer">
          RSS feed
        </a>
      </p>
      {error && <p className="error">{error}</p>}

      <form onSubmit={createPost} className="inline-form">
        <input placeholder="slug (e.g. welcome-post)" value={newSlug} onChange={(e) => setNewSlug(e.target.value)} required />
        <input placeholder="Post title" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} required />
        <button type="submit">Create post</button>
      </form>

      <table className="page-list">
        <thead>
          <tr>
            <th>Title</th>
            <th>Slug</th>
            <th>Status</th>
            <th>Link</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {posts.map((p) => (
            <tr key={p.id} className={p.id === selectedId ? "page-row-selected" : ""} onClick={() => selectPost(p)}>
              <td>{p.title}</td>
              <td>{p.slug}</td>
              <td>
                {p.status}
                {p.status === "DRAFT" && p.scheduledAt && ` (scheduled ${new Date(p.scheduledAt).toLocaleString()})`}
              </td>
              <td>
                {p.status === "PUBLISHED" && (
                  <a href={p.publicUrl} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                    view
                  </a>
                )}
              </td>
              <td>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    remove(p.id);
                  }}
                >
                  Delete
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {selected && (
        <div className="page-editor">
          <h3>
            Editing: {selected.title} ({selected.status})
          </h3>

          <div className="inline-form">
            <input placeholder="Author name" value={authorName} onChange={(e) => setAuthorName(e.target.value)} />
            <input placeholder="tags, comma, separated" value={tagsInput} onChange={(e) => setTagsInput(e.target.value)} style={{ flex: 1 }} />
            <button type="button" onClick={saveMeta}>
              Save details
            </button>
          </div>

          <SeoPanel title={selected.title} blocks={blocks} />

          <BlockList blocks={blocks} onChange={setBlocks} allowColumns forms={forms} videos={videos} />

          <div className="inline-form">
            <button type="button" onClick={saveBlocks} disabled={busy}>
              Save content
            </button>
            <button type="button" onClick={togglePublish} disabled={busy}>
              {selected.status === "PUBLISHED" ? "Unpublish" : "Publish"}
            </button>
          </div>

          {selected.status === "DRAFT" && (
            <div className="inline-form">
              {selected.scheduledAt ? (
                <>
                  <p>Scheduled to publish at {new Date(selected.scheduledAt).toLocaleString()}</p>
                  <button type="button" onClick={cancelSchedule} disabled={busy}>
                    Cancel schedule
                  </button>
                </>
              ) : (
                <>
                  <input type="datetime-local" value={scheduleInput} onChange={(e) => setScheduleInput(e.target.value)} />
                  <button type="button" onClick={schedulePost} disabled={busy || !scheduleInput}>
                    Schedule
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
