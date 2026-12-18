import { useEffect, useState } from "react";
import {
  api,
  PAGE_GOALS,
  PAGE_GOAL_LABELS,
  type CrmRecordDto,
  type LandingPageDto,
  type LeadFormDto,
  type PageAnalyticsDto,
  type PageBlockDto,
  type PageGoal,
  type PageTheme,
  type VideoDto,
} from "./api.js";
import { useSession } from "./session.js";
import { BlockList } from "./BlockList.js";
import { computeSeoRecommendations } from "./seoRecommendations.js";

const PAGE_THEMES: PageTheme[] = ["DEFAULT", "DARK", "BOLD", "MINIMAL"];

// Mirrors pagesService.ts's SAFE_FONT_FAMILIES exactly - a closed list, not
// free text, so every value this form can ever submit already passes the
// server's render-time validation (see resolveThemeVars). Same reasoning
// for color pickers below: <input type="color"> only ever produces a
// #rrggbb value, so the common path is safe well before the server
// re-validates it.
const CUSTOM_THEME_FONTS = ["system-ui, sans-serif", "Georgia, serif", "Helvetica, Arial, sans-serif", "'Courier New', monospace"];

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
  customThemeId,
}: {
  pageId: string;
  blocks: PageBlockDto[];
  theme: PageTheme;
  metaDescription: string;
  customThemeId: string | null;
}) {
  const [html, setHtml] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .previewPage(pageId, blocks, theme, metaDescription || null, customThemeId)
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
  }, [pageId, JSON.stringify(blocks), theme, metaDescription, customThemeId]);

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
        {analytics.totalClicks > 0 && (
          <>
            {" "}
            &middot; {analytics.totalClicks} button clicks &middot; {(analytics.clickThroughRate * 100).toFixed(1)}% click-through rate
          </>
        )}
      </p>
      {analytics.byClickTarget.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Button destination</th>
              <th>Clicks</th>
            </tr>
          </thead>
          <tbody>
            {analytics.byClickTarget.map((t) => (
              <tr key={t.target}>
                <td>{t.target}</td>
                <td>{t.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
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
  const [newGoal, setNewGoal] = useState<PageGoal | "">("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [blocks, setBlocks] = useState<PageBlockDto[]>([]);
  const [metaDescription, setMetaDescription] = useState("");
  const [theme, setTheme] = useState<PageTheme>("DEFAULT");
  const [customThemeId, setCustomThemeId] = useState<string | null>(null);
  const [customThemes, setCustomThemes] = useState<CrmRecordDto[]>([]);
  const [newThemeName, setNewThemeName] = useState("");
  const [newThemeBg, setNewThemeBg] = useState("#ffffff");
  const [newThemeFg, setNewThemeFg] = useState("#1a1a1a");
  const [newThemeAccent, setNewThemeAccent] = useState("#1a1a1a");
  const [newThemeAccentFg, setNewThemeAccentFg] = useState("#ffffff");
  const [newThemeFont, setNewThemeFont] = useState(CUSTOM_THEME_FONTS[0]);
  const [busy, setBusy] = useState(false);
  const [scheduleInput, setScheduleInput] = useState("");
  const [forms, setForms] = useState<LeadFormDto[]>([]);
  const [videos, setVideos] = useState<VideoDto[]>([]);

  async function refreshCustomThemes() {
    api.listRecords("page_theme").then(setCustomThemes).catch(() => setCustomThemes([]));
  }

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
    refreshCustomThemes();
  }, []);

  const selected = pages.find((p) => p.id === selectedId) ?? null;

  function selectPage(page: LandingPageDto) {
    setSelectedId(page.id);
    setBlocks(page.blocks);
    setMetaDescription(page.metaDescription ?? "");
    setTheme(page.theme);
    setCustomThemeId(page.customThemeId);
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

  async function saveCustomTheme(next: string | null) {
    if (!selected) return;
    setCustomThemeId(next);
    try {
      await api.setPageCustomTheme(selected.id, next);
      await refresh();
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to apply custom theme");
    }
  }

  async function createCustomTheme(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.createRecord("page_theme", {
        name: newThemeName,
        bg_color: newThemeBg,
        fg_color: newThemeFg,
        accent_color: newThemeAccent,
        accent_fg_color: newThemeAccentFg,
        font_family: newThemeFont,
      });
      setNewThemeName("");
      await refreshCustomThemes();
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create custom theme");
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
      const page = await api.createPage(newSlug, newTitle, newGoal || undefined);
      setNewSlug("");
      setNewTitle("");
      setNewGoal("");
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

  async function schedulePage() {
    if (!selected || !scheduleInput) return;
    setBusy(true);
    try {
      await api.schedulePage(selected.id, new Date(scheduleInput).toISOString());
      setScheduleInput("");
      await refresh();
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to schedule page");
    } finally {
      setBusy(false);
    }
  }

  async function cancelPageSchedule() {
    if (!selected) return;
    setBusy(true);
    try {
      await api.schedulePage(selected.id, null);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to cancel schedule");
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
        <select value={newGoal} onChange={(e) => setNewGoal(e.target.value as PageGoal | "")}>
          <option value="">Blank page</option>
          {PAGE_GOALS.map((g) => (
            <option key={g} value={g}>
              {PAGE_GOAL_LABELS[g]}
            </option>
          ))}
        </select>
        <button type="submit">Create page</button>
      </form>

      <table className="page-list">
        <thead>
          <tr>
            <th>Title</th>
            <th>Slug</th>
            <th>Goal</th>
            <th>Status</th>
            <th>Link</th>
          </tr>
        </thead>
        <tbody>
          {pages.map((p) => (
            <tr key={p.id} className={p.id === selectedId ? "page-row-selected" : ""} onClick={() => selectPage(p)}>
              <td>{p.title}</td>
              <td>{p.slug}</td>
              <td>{p.goal ? <span className="page-goal-tag">{PAGE_GOAL_LABELS[p.goal]}</span> : "-"}</td>
              <td>
                {p.status}
                {p.status === "DRAFT" && p.scheduledAt && ` (scheduled ${new Date(p.scheduledAt).toLocaleString()})`}
              </td>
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

          <fieldset className="custom-themes">
            <legend>Custom theme</legend>
            <p>Overrides the built-in theme above when set. Leave on "Built-in theme" to use it instead.</p>
            <div className="inline-form">
              <select value={customThemeId ?? ""} onChange={(e) => saveCustomTheme(e.target.value || null)}>
                <option value="">Built-in theme</option>
                {customThemes.map((t) => (
                  <option key={t.id} value={t.id}>
                    {String(t.properties.name ?? t.primaryLabel ?? t.id)}
                  </option>
                ))}
              </select>
            </div>

            <form onSubmit={createCustomTheme} className="inline-form">
              <input
                placeholder="New theme name"
                value={newThemeName}
                onChange={(e) => setNewThemeName(e.target.value)}
                required
              />
              <label>
                Background <input type="color" value={newThemeBg} onChange={(e) => setNewThemeBg(e.target.value)} />
              </label>
              <label>
                Text <input type="color" value={newThemeFg} onChange={(e) => setNewThemeFg(e.target.value)} />
              </label>
              <label>
                Accent <input type="color" value={newThemeAccent} onChange={(e) => setNewThemeAccent(e.target.value)} />
              </label>
              <label>
                Accent text <input type="color" value={newThemeAccentFg} onChange={(e) => setNewThemeAccentFg(e.target.value)} />
              </label>
              <label>
                Font{" "}
                <select value={newThemeFont} onChange={(e) => setNewThemeFont(e.target.value)}>
                  {CUSTOM_THEME_FONTS.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit">Save as new custom theme</button>
            </form>
          </fieldset>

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

              {selected.status === "DRAFT" && (
                <div className="inline-form">
                  {selected.scheduledAt ? (
                    <>
                      <p>Scheduled to publish at {new Date(selected.scheduledAt).toLocaleString()}</p>
                      <button type="button" onClick={cancelPageSchedule} disabled={busy}>
                        Cancel schedule
                      </button>
                    </>
                  ) : (
                    <>
                      <input type="datetime-local" value={scheduleInput} onChange={(e) => setScheduleInput(e.target.value)} />
                      <button type="button" onClick={schedulePage} disabled={busy || !scheduleInput}>
                        Schedule
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            <PagePreview
              pageId={selected.id}
              blocks={blocks}
              theme={theme}
              metaDescription={metaDescription}
              customThemeId={customThemeId}
            />
          </div>
        </div>
      )}
    </section>
  );
}
