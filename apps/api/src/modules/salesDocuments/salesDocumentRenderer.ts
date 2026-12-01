import { escapeHtml, safeUrl } from "../../lib/html.js";

/** Plain interstitial page, not an instant redirect - the point of
 * "tracked document sharing" is a page that logs the view AND gives the
 * viewer something to look at/click, same reasoning a real sales-content
 * tool (that this feature is modeled on) uses a landing page rather than
 * a silent 302. */
export function renderSalesDocumentHtml(params: { title: string; fileUrl: string }): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(params.title)}</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 720px; margin: 2rem auto; padding: 0 1rem; line-height: 1.5; color: #1a1a1a; }
  iframe { width: 100%; height: 70vh; border: 1px solid #ddd; border-radius: 8px; margin-top: 1rem; }
  .doc-open-link { display: inline-block; margin-top: 1rem; background: #1a1a1a; color: #fff; padding: 0.6rem 1.2rem; border-radius: 6px; text-decoration: none; }
</style>
</head>
<body>
<h1>${escapeHtml(params.title)}</h1>
<iframe src="${safeUrl(params.fileUrl)}" title="${escapeHtml(params.title)}"></iframe>
<p><a class="doc-open-link" href="${safeUrl(params.fileUrl)}" target="_blank" rel="noreferrer">Open in a new tab</a></p>
</body>
</html>`;
}
