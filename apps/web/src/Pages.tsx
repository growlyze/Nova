import { useEffect, useState } from "react";
import { api, type LandingPageDto, type LeadFormDto, type PageAnalyticsDto, type PageBlockDto, type PageTheme, type VideoDto } from "./api.js";
import { useSession } from "./session.js";
import { BlockList } from "./BlockList.js";
import { computeSeoRecommendations } from "./seoRecommendations.js";

const PAGE_THEMES: PageTheme[] = ["DEFAULT", "DARK", "BOLD", "MINIMAL"];

function SeoPanel({
  title,
  metaDescription,
  blocks,
}: {
  title: string;
  metaDescription?: string | null;
  blocks: PageBlockDto[];
}) {
  const recommendations = computeSeoRecommendations({ title, metaDescription, blocks });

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

export function Pages() {
  const { me } = useSession();
  const [pages, setPages] = useState<LandingPageDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [newSlug, setNewSlug] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [blocks, setBlocks] = useState<PageBlockDto[]>([]);
  const [metaDescription, setMetaDescription] = useState("");
  const [theme, setTheme] = useState<PageTheme>("DEFAULT");
  const [busy, setBusy] = useState(false);
  const [forms, setForms] = useState<LeadFormDto[]>([]);
  const [videos, setVideos] = useState<VideoDto[]>([]);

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
    // "form"/"video" blocks (BlockList.tsx) pick from these - fetched once
    // here rather than per-block, same reasoning as ShareWithContact.tsx's
    // contact list.
    api.listLeadForms().then(setForms).catch(() => setForms([]));
    api.listVideos().then(setVideos).catch(() => setVideos([]));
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

          <SeoPanel title={selected.title} metaDescription={metaDescription} blocks={blocks} />

          <div className="page-editor-columns">
            <div className="page-block-list">
              <BlockList blocks={blocks} onChange={setBlocks} allowColumns forms={forms} videos={videos} />

              <div className="inline-form">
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
