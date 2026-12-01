import { escapeHtml } from "../../lib/html.js";

interface QuoteLike {
  primaryLabel: string | null;
  properties: unknown;
}
interface LineItemLike {
  properties: unknown;
}

function propsOf(properties: unknown): Record<string, unknown> {
  return properties && typeof properties === "object" ? (properties as Record<string, unknown>) : {};
}

function basePage(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 640px; margin: 2rem auto; padding: 0 1rem; line-height: 1.5; color: #1a1a1a; }
  table { width: 100%; border-collapse: collapse; margin: 1rem 0; }
  th, td { text-align: left; padding: 0.5rem; border-bottom: 1px solid #eee; }
  th:last-child, td:last-child { text-align: right; }
  .total-row td { font-weight: 600; border-top: 2px solid #1a1a1a; }
  .status-badge { display: inline-block; padding: 0.2rem 0.6rem; border-radius: 999px; background: #f0f0f0; font-size: 0.8rem; }
  form { display: inline; }
  button { font: inherit; padding: 0.5rem 1.2rem; border: none; border-radius: 6px; cursor: pointer; margin-right: 0.5rem; }
  .accept { background: #1a7a3a; color: #fff; }
  .decline { background: #b3261e; color: #fff; }
</style>
</head>
<body>
${body}
</body>
</html>`;
}

export function renderQuotePageHtml(params: { tenantSlug: string; quoteId: string; quote: QuoteLike; lineItems: LineItemLike[] }): string {
  const props = propsOf(params.quote.properties);
  const status = String(props.status ?? "draft");
  const rows = params.lineItems
    .map((li) => {
      const p = propsOf(li.properties);
      return `<tr><td>${escapeHtml(p.product_name)}</td><td>${escapeHtml(p.quantity)}</td><td>${escapeHtml(p.unit_price)}</td><td>${escapeHtml(p.line_total)}</td></tr>`;
    })
    .join("");

  const base = `/public/quotes/${encodeURIComponent(params.tenantSlug)}/${encodeURIComponent(params.quoteId)}`;
  const actions =
    status === "sent"
      ? `<form method="POST" action="${base}/respond"><input type="hidden" name="action" value="accept" /><button type="submit" class="accept">Accept</button></form>
<form method="POST" action="${base}/respond"><input type="hidden" name="action" value="decline" /><button type="submit" class="decline">Decline</button></form>`
      : "";

  return basePage(
    params.quote.primaryLabel ?? "Quote",
    `<h1>${escapeHtml(params.quote.primaryLabel ?? "Quote")}</h1>
<p><span class="status-badge">${escapeHtml(status)}</span>${props.expiration_date ? ` &middot; Expires ${escapeHtml(props.expiration_date)}` : ""}</p>
<table>
<thead><tr><th>Item</th><th>Qty</th><th>Unit price</th><th>Line total</th></tr></thead>
<tbody>${rows}
<tr class="total-row"><td colspan="3">Total</td><td>${escapeHtml(props.total_amount ?? 0)}</td></tr>
</tbody>
</table>
${actions}`,
  );
}

export function renderQuoteResponseHtml(params: { title: string; message: string }): string {
  return basePage(params.title, `<p>${escapeHtml(params.message)}</p>`);
}
