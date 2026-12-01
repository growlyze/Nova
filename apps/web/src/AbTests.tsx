import { useEffect, useState, type FormEvent } from "react";
import { api, type AbTestDto, type AbTestResultsDto, type LandingPageDto } from "./api.js";
import { useSession } from "./session.js";

function AbTestResults({ test }: { test: AbTestDto }) {
  const [results, setResults] = useState<AbTestResultsDto | null>(null);

  useEffect(() => {
    api.getAbTestResults(test.id).then(setResults).catch(() => setResults(null));
  }, [test.id]);

  if (!results) return null;

  return (
    <table>
      <thead>
        <tr>
          <th>Variant</th>
          <th>Views</th>
          <th>Conversions</th>
          <th>Conversion rate</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>A: {test.variantAPage.title}</td>
          <td>{results.variantA.views}</td>
          <td>{results.variantA.conversions}</td>
          <td>{(results.variantA.conversionRate * 100).toFixed(1)}%</td>
        </tr>
        <tr>
          <td>B: {test.variantBPage.title}</td>
          <td>{results.variantB.views}</td>
          <td>{results.variantB.conversions}</td>
          <td>{(results.variantB.conversionRate * 100).toFixed(1)}%</td>
        </tr>
      </tbody>
    </table>
  );
}

export function AbTests() {
  const { me } = useSession();
  const [tests, setTests] = useState<AbTestDto[]>([]);
  const [pages, setPages] = useState<LandingPageDto[]>([]);
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [variantAPageId, setVariantAPageId] = useState("");
  const [variantBPageId, setVariantBPageId] = useState("");
  const [trafficSplitPercentA, setTrafficSplitPercentA] = useState(50);
  const [ctaText, setCtaText] = useState("Learn more");
  const [ctaUrl, setCtaUrl] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      const [t, p] = await Promise.all([api.listAbTests(), api.listPages()]);
      setTests(t);
      setPages(p);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load A/B tests");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function create(e: FormEvent) {
    e.preventDefault();
    try {
      await api.createAbTest({ slug, name, variantAPageId, variantBPageId, trafficSplitPercentA, ctaText, ctaUrl });
      setSlug("");
      setName("");
      setVariantAPageId("");
      setVariantBPageId("");
      setCtaUrl("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create A/B test");
    }
  }

  async function toggleActive(test: AbTestDto) {
    await api.setAbTestActive(test.id, !test.isActive);
    refresh();
  }

  async function remove(testId: string) {
    await api.deleteAbTest(testId);
    refresh();
  }

  return (
    <section>
      <h2>A/B tests</h2>
      <p>
        Splits traffic between two existing pages at one shared public URL. Each variant automatically gets a
        call-to-action button - its clicks are logged as conversions for whichever variant was shown, then the
        visitor is redirected to your chosen URL. Create both page variants in Pages first.
      </p>

      <h3>New test</h3>
      <form className="inline-form" onSubmit={create}>
        <input placeholder="slug (e.g. pricing-test)" value={slug} onChange={(e) => setSlug(e.target.value)} required />
        <input placeholder="Test name" value={name} onChange={(e) => setName(e.target.value)} required />
        <select value={variantAPageId} onChange={(e) => setVariantAPageId(e.target.value)} required>
          <option value="">Variant A page...</option>
          {pages.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
        <select value={variantBPageId} onChange={(e) => setVariantBPageId(e.target.value)} required>
          <option value="">Variant B page...</option>
          {pages.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
        <input
          type="number"
          min={0}
          max={100}
          value={trafficSplitPercentA}
          onChange={(e) => setTrafficSplitPercentA(Number(e.target.value))}
        />
        <span>% to A</span>
        <input placeholder="CTA button text" value={ctaText} onChange={(e) => setCtaText(e.target.value)} required />
        <input placeholder="Redirect URL after click" value={ctaUrl} onChange={(e) => setCtaUrl(e.target.value)} required />
        <button type="submit" disabled={!variantAPageId || !variantBPageId}>
          Create test
        </button>
      </form>
      {error && <p className="error">{error}</p>}

      {tests.map((t) => (
        <div key={t.id} className="object-type-card">
          <strong>{t.name}</strong>{" "}
          <a href={`${window.location.origin}/public/ab/${me.tenantSlug}/${t.slug}`} target="_blank" rel="noreferrer">
            Open public link
          </a>
          <p>
            <label className="checkbox-field">
              <input type="checkbox" checked={t.isActive} onChange={() => toggleActive(t)} />
              Active
            </label>{" "}
            <button type="button" onClick={() => remove(t.id)}>
              Delete
            </button>
          </p>
          <AbTestResults test={t} />
        </div>
      ))}
      {tests.length === 0 && <p>No A/B tests yet.</p>}
    </section>
  );
}
