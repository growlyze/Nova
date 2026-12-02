import { useEffect, useState } from "react";
import { api } from "./api.js";

/**
 * Where a tenant gets the embeddable website-tracking snippet
 * (lib/trackingScript.ts on the API side) - the piece that makes real
 * cross-session visitor tracking on the TENANT'S OWN external site
 * possible at all (distinct from Pages' built-in analytics, which only
 * covers Nova-hosted pages). Read-only: there's nothing to configure here
 * yet beyond copying the snippet - see docs/ARCHITECTURE.md -> "Website
 * visitor tracking".
 */
export function TrackingSettings() {
  const [snippet, setSnippet] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    api
      .getTrackingSnippet()
      .then((r) => setSnippet(r.snippet))
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load tracking snippet"));
  }, []);

  async function copy() {
    if (!snippet) return;
    try {
      await navigator.clipboard.writeText(snippet);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API can be blocked (permissions, insecure context) - the
      // snippet is still selectable/copyable by hand from the <pre>, so
      // this never blocks the actual task, just skips the convenience.
    }
  }

  return (
    <section>
      <h2>Website tracking</h2>
      <p>
        Paste this snippet into your own website's HTML (just before <code>&lt;/body&gt;</code>) to start tracking visitors
        there - page views, and, once a visitor fills out an embedded form or you call <code>nova.identify(email)</code> from
        your own JS, their full history merges onto that person's Contact record automatically.
      </p>

      {error && <p className="error">{error}</p>}
      {!error && !snippet && <p>Loading...</p>}

      {snippet && (
        <>
          <pre className="nova-code-block">{snippet}</pre>
          <button type="button" onClick={copy}>
            {copied ? "Copied!" : "Copy snippet"}
          </button>
        </>
      )}

      <h3>What this does</h3>
      <ul>
        <li>Tracks every page view on your site, with referrer and UTM attribution.</li>
        <li>Remembers each visitor across sessions (first-party, no third-party cookies).</li>
        <li>Merges a visitor's entire history onto their Contact record the moment they're identified - via an embedded Nova form, or your own site's JS calling <code>nova.identify(email, name)</code>.</li>
        <li>Shows up in the "Activity" section on that Contact's record.</li>
      </ul>
    </section>
  );
}
