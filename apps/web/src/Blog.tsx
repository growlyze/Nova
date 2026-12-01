import { useEffect, useState } from "react";
import { api, type BlogPostDto, type PageBlockDto } from "./api.js";
import { useSession } from "./session.js";

const BLOCK_TYPES: PageBlockDto["type"][] = ["heading", "paragraph", "image", "button", "divider"];

function emptyBlock(type: PageBlockDto["type"]): PageBlockDto {
  switch (type) {
    case "heading":
      return { type, text: "", level: 2 };
    case "paragraph":
      return { type, text: "" };
    case "image":
      return { type, url: "", alt: "" };
    case "button":
      return { type, text: "", href: "" };
    case "divider":
      return { type };
  }
}

export function Blog() {
  const { me } = useSession();
  const [posts, setPosts] = useState<BlogPostDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [newSlug, setNewSlug] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [blocks, setBlocks] = useState<PageBlockDto[]>([]);
  const [newBlockType, setNewBlockType] = useState<PageBlockDto["type"]>("heading");
  const [authorName, setAuthorName] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [busy, setBusy] = useState(false);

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

  function updateBlock(index: number, next: PageBlockDto) {
    setBlocks((current) => current.map((b, i) => (i === index ? next : b)));
  }

  function removeBlock(index: number) {
    setBlocks((current) => current.filter((_, i) => i !== index));
  }

  function moveBlock(index: number, direction: -1 | 1) {
    setBlocks((current) => {
      const next = [...current];
      const target = index + direction;
      if (target < 0 || target >= next.length) return current;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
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
              <td>{p.status}</td>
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

          {blocks.map((block, index) => (
            <div className="page-block-editor" key={index}>
              <strong>{block.type}</strong>
              {(block.type === "heading" || block.type === "paragraph") && (
                <input
                  placeholder="Text"
                  value={block.text}
                  onChange={(e) => updateBlock(index, { ...block, text: e.target.value })}
                />
              )}
              {block.type === "image" && (
                <>
                  <input placeholder="Image URL" value={block.url} onChange={(e) => updateBlock(index, { ...block, url: e.target.value })} />
                  <input placeholder="Alt text" value={block.alt ?? ""} onChange={(e) => updateBlock(index, { ...block, alt: e.target.value })} />
                </>
              )}
              {block.type === "button" && (
                <>
                  <input placeholder="Button text" value={block.text} onChange={(e) => updateBlock(index, { ...block, text: e.target.value })} />
                  <input placeholder="Link URL" value={block.href} onChange={(e) => updateBlock(index, { ...block, href: e.target.value })} />
                </>
              )}
              <button type="button" onClick={() => moveBlock(index, -1)}>
                ↑
              </button>
              <button type="button" onClick={() => moveBlock(index, 1)}>
                ↓
              </button>
              <button type="button" onClick={() => removeBlock(index)}>
                Remove
              </button>
            </div>
          ))}

          <div className="inline-form">
            <select value={newBlockType} onChange={(e) => setNewBlockType(e.target.value as PageBlockDto["type"])}>
              {BLOCK_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <button type="button" onClick={() => setBlocks((current) => [...current, emptyBlock(newBlockType)])}>
              Add block
            </button>
            <button type="button" onClick={saveBlocks} disabled={busy}>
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
