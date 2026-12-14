import { escapeHtml } from "../../lib/html.js";

/** Iframe-embeddable button, same baseHtmlPage-wrapped shape as
 * formRenderer.ts's renderLeadFormHtml - a plain `<a>` (no JS needed) so
 * it works dropped into any site, pointed at the click-tracking redirect
 * route rather than targetUrl directly (see publicCtaRoutes.ts). */
export function renderCtaHtml(params: { ctaName: string; buttonText: string; clickUrl: string }): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(params.ctaName)}</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 0; padding: 0.75rem; display: flex; align-items: center; justify-content: center; }
  a.nova-cta-button { display: inline-block; font: inherit; font-weight: 600; padding: 0.75rem 1.5rem; border-radius: 6px; background: #1a1a1a; color: #fff; text-decoration: none; text-align: center; }
  a.nova-cta-button:hover { opacity: 0.9; }
</style>
</head>
<body>
<a class="nova-cta-button" href="${escapeHtml(params.clickUrl)}" target="_top">${escapeHtml(params.buttonText)}</a>
</body>
</html>`;
}
