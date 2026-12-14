import { useEffect, useState, type FormEvent } from "react";
import { api, type CtaAnalyticsDto, type CtaDto } from "./api.js";

function CtaAnalytics({ ctaId }: { ctaId: string }) {
  const [analytics, setAnalytics] = useState<CtaAnalyticsDto | null>(null);

  useEffect(() => {
    api.getCtaAnalytics(ctaId).then(setAnalytics).catch(() => setAnalytics(null));
  }, [ctaId]);

  if (!analytics) return null;
  if (analytics.totalViews === 0 && analytics.totalClicks === 0) return null;

  return (
    <p className="nova-hint">
      {analytics.totalViews} views &middot; {analytics.totalClicks} clicks &middot;{" "}
      {(analytics.clickThroughRate * 100).toFixed(1)}% click-through rate
    </p>
  );
}

export function CallsToAction() {
  const [ctas, setCtas] = useState<CtaDto[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [buttonText, setButtonText] = useState("");
  const [targetUrl, setTargetUrl] = useState("");

  async function refresh() {
    try {
      setCtas(await api.listCtas());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load calls-to-action");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.createCta({ name, buttonText, targetUrl });
      setName("");
      setButtonText("");
      setTargetUrl("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create CTA");
    }
  }

  async function remove(ctaId: string) {
    await api.deleteCta(ctaId);
    refresh();
  }

  return (
    <section>
      <h2>Calls-to-action</h2>
      <p>
        A reusable, trackable button you create once and drop into any site via an <code>&lt;iframe&gt;</code>. Clicks route through
        Nova first, so views and clicks are both measured.
      </p>

      <h3>New CTA</h3>
      <form className="inline-form" onSubmit={create}>
        <input placeholder="CTA name" value={name} onChange={(e) => setName(e.target.value)} required />
        <input placeholder="Button text" value={buttonText} onChange={(e) => setButtonText(e.target.value)} required />
        <input
          placeholder="Destination URL (https://...)"
          type="url"
          value={targetUrl}
          onChange={(e) => setTargetUrl(e.target.value)}
          required
        />
        <button type="submit">Create CTA</button>
      </form>
      {error && <p className="error">{error}</p>}

      <h3>Your calls-to-action</h3>
      {ctas.map((c) => (
        <div key={c.id} className="object-type-card">
          <strong>{c.name}</strong>
          <p className="nova-hint">"{c.buttonText}" &rarr; {c.targetUrl}</p>
          <CtaAnalytics ctaId={c.id} />
          <p>
            <a href={c.embedUrl} target="_blank" rel="noreferrer">
              Preview
            </a>{" "}
            &middot;{" "}
            <button type="button" onClick={() => remove(c.id)}>
              Delete
            </button>
          </p>
          <label>
            Embed snippet
            <textarea
              readOnly
              rows={2}
              className="embed-snippet"
              value={`<iframe src="${c.embedUrl}" width="240" height="70" frameborder="0"></iframe>`}
              onClick={(e) => (e.target as HTMLTextAreaElement).select()}
            />
          </label>
        </div>
      ))}
      {ctas.length === 0 && <p>No calls-to-action yet.</p>}
    </section>
  );
}
