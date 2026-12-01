import { escapeHtml } from "../../lib/html.js";

/** A plain, styled HTML table - meant to be embedded via `<iframe>` the
 * same way the booking page/chat widget are, so a tenant can drop a
 * HubDB-equivalent table straight into their own site with zero
 * JavaScript of their own. The JSON endpoint (same data) is for a tenant
 * who wants to render it themselves instead. */
export function renderCustomTableHtml(params: {
  label: string;
  columns: { name: string; label: string }[];
  rows: { data: Record<string, unknown> }[];
}): string {
  const header = params.columns.map((c) => `<th>${escapeHtml(c.label)}</th>`).join("");
  const body = params.rows
    .map((r) => `<tr>${params.columns.map((c) => `<td>${escapeHtml(String(r.data[c.name] ?? ""))}</td>`).join("")}</tr>`)
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(params.label)}</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 1rem; color: #1a1a1a; }
  table { border-collapse: collapse; width: 100%; }
  th, td { text-align: left; padding: 0.5rem 0.75rem; border-bottom: 1px solid #e2e2e2; }
  th { color: #666; font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.02em; }
</style>
</head>
<body>
<table>
<thead><tr>${header}</tr></thead>
<tbody>
${body || `<tr><td colspan="${params.columns.length}">No rows yet.</td></tr>`}
</tbody>
</table>
</body>
</html>`;
}
