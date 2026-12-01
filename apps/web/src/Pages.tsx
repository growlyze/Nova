import { useEffect, useState } from "react";
import { api, type LandingPageDto, type PageAnalyticsDto, type PageBlockDto, type PageTheme } from "./api.js";
import { useSession } from "./session.js";

const BLOCK_TYPES: PageBlockDto["type"][] = ["heading", "paragraph", "image", "button", "divider"];
const PAGE_THEMES: PageTheme[] = ["DEFAULT", "DARK", "BOLD", "MINIMAL"];

function PagePreview({
  pageId,
  blocks,
  theme,
  metaDescription,
}: {
  pageId: string;
  blocks: PageBlockDto[];
  theme: PageTheme;
  metaDescription: string;
}) {
  const [html, setHtml] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .previewPage(pageId, blocks, theme, metaDescription || null)
      .then((res) => {
        if (!cancelled) setHtml(res.html);
      })
      .catch(() => {
        if (!cancelled) setHtml(null);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageId, JSON.stringify(blocks), theme, metaDescription]);

  if (!html) return null;

  return (
    <div className="page-preview-pane">
      <strong>Live preview</strong>
      <iframe title="Page preview" srcDoc={html} className="page-preview-frame" />
    </div>
  );
}

function PageAnalytics({ pageId }: { pageId: string }) {
  const [analytics, setAnalytics] = useState<PageAnalyticsDto | null>(null);

  useEffect(() => {
    api.getPageAnalytics(pageId).then(setAnalytics).catch(() => setAnalytics(null));
  }, [pageId]);

  if (!analytics) return null;

  return (
    <div className="object-type-card">
      <strong>Analytics</strong>
      <p>
        {analytics.totalViews} views &middot; {analytics.totalConversions} conversions &middot;{" "}
        {(analytics.conversionRate * 100).toFixed(1)}% conversion rate
      </p>
      {analytics.byDay.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Day</th>
              <th>Views</th>
              <th>Conversions</th>
            </tr>
          </thead>
          <tbody>
            {analytics.byDay.map((d) => (
              <tr key={d.day}>
                <td>{d.day}</td>
                <td>{d.views}</td>
                <td>{d.conversions}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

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

export function Pages() {
  const { me } = useSession();
  const [pages, setPages] = useState<LandingPageDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [newSlug, setNewSlug] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [blocks, setBlocks] = useState<PageBlockDto[]>([]);
  const [newBlockType, setNewBlockType] = useState<PageBlockDto["type"]>("heading");
  const [metaDescription, setMetaDescription] = useState("");
  const [theme, setTheme] = useState<PageTheme>("DEFAULT");
  const [busy, setBusy] = useState(false);

  async function refresh() {
    try {
      const list = await api.listPages();
      setPages(list);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load pages");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  const selected = pages.find((p) => p.id === selectedId) ?? null;

  function selectPage(page: LandingPageDto) {
    setSelectedId(page.id);
    setBlocks(page.blocks);
    setMetaDescription(page.metaDescription ?? "");
    setTheme(page.theme);
  }

  async function saveTheme(next: PageTheme) {
    if (!selected) return;
    setTheme(next);
    try {
      await api.updatePageTheme(selected.id, next);
      await refresh();
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save theme");
    }
  }

  async function saveMeta() {
    if (!selected) return;
    try {
      await api.updatePageMeta(selected.id, metaDescription || null);
      await refresh();
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save meta description");
    }
  }

  async function createPage(e: React.FormEvent) {
    e.preventDefault();
    try {
      const page = await api.createPage(newSlug, newTitle);
      setNewSlug("");
      setNewTitle("");
      await refresh();
      selectPage(page);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create page");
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
      const updated = await api.updatePageBlocks(selected.id, blocks);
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
      await api.setPageStatus(selected.id, selected.status === "PUBLISHED" ? "DRAFT" : "PUBLISHED");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to change publish status");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <h2>Pages</h2>
      <p>
        <a href={`${window.location.origin}/public/sitemap/${me.tenantSlug}`} target="_blank" rel="noreferrer">
          Sitemap
        </a>{" "}
        &middot;{" "}
        <a href={`${window.location.origin}/public/robots/${me.tenantSlug}`} target="_blank" rel="noreferrer">
          robots.txt
        </a>
      </p>
      {error && <p className="error">{error}</p>}

      <form onSubmit={createPage} className="inline-form">
        <input placeholder="slug (e.g. pricing)" value={newSlug} onChange={(e) => setNewSlug(e.target.value)} required />
        <input placeholder="Page title" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} required />
        <button type="submit">Create page</button>
      </form>

      <table className="page-list">
        <thead>
          <tr>
            <th>Title</th>
            <th>Slug</th>
            <th>Status</th>
            <th>Link</th>
          </tr>
        </thead>
        <tbody>
          {pages.map((p) => (
            <tr key={p.id} className={p.id === selectedId ? "page-row-selected" : ""} onClick={() => selectPage(p)}>
              <td>{p.title}</td>
              <td>{p.slug}</td>
              <td>{p.status}</td>
              <td>
                {p.status === "PUBLISHED" && (
                  <a href={p.publicUrl} target="_blank" rel="noreferrer">
                    view
                  </a>
                )}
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

          <PageAnalytics pageId={selected.id} />

          <div className="inline-form">
            <input
              placeholder="SEO meta description"
              value={metaDescription}
              onChange={(e) => setMetaDescription(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="button" onClick={saveMeta}>
              Save meta description
            </button>
          </div>

          <div className="inline-form">
            <label>
              Theme{" "}
              <select value={theme} onChange={(e) => saveTheme(e.target.value as PageTheme)}>
                {PAGE_THEMES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="page-editor-columns">
            <div className="page-block-list">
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

            <PagePreview pageId={selected.id} blocks={blocks} theme={theme} metaDescription={metaDescription} />
          </div>
        </div>
      )}
    </section>
  );
}
