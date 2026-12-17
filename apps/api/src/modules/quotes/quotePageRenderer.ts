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
  .accept-panel { display: block; border: 1px solid #ddd; border-radius: 8px; padding: 1rem; margin-top: 1rem; max-width: 420px; }
  .accept-panel label { display: block; font-weight: 600; margin-bottom: 0.25rem; }
  .accept-panel input[type="text"] { width: 100%; padding: 0.4rem; margin-bottom: 0.75rem; box-sizing: border-box; }
  .sig-pad { border: 1px solid #ccc; border-radius: 4px; touch-action: none; cursor: crosshair; display: block; margin-bottom: 0.5rem; }
  .sig-clear { background: #eee; color: #1a1a1a; padding: 0.3rem 0.7rem; font-size: 0.85rem; }
  .signature-block img { max-width: 260px; display: block; border: 1px solid #eee; border-radius: 4px; margin-top: 0.3rem; }
</style>
</head>
<body>
${body}
</body>
</html>`;
}

/**
 * Signature pad (added 2026-12-02, for quote e-signature capture) - plain
 * mouse/touch pointer events on a <canvas>, no new npm dependency (this app
 * has zero signature-pad libraries, same "dependency-free inline script"
 * choice as the booking page's timezone-detect script above). On submit,
 * the canvas is serialized to a PNG data URL into a hidden field - this is
 * the only reason the accept form needs client-side JS at all; declining
 * (and the whole rest of this no-JS <form> flow) stays plain HTML.
 * Client-side "did they actually draw anything" guard is UX-only - the
 * real requirement (a non-empty signatureDataUrl) is enforced server-side
 * in quotesService.ts's setQuoteStatus; this isn't legally-binding e-sign
 * compliance, just real parity with what most quote tools' "accept" flow
 * actually amounts to.
 */
function signaturePadScript(): string {
  return `<script>(function(){
  var canvas = document.getElementById('sig-canvas');
  if (!canvas) return;
  var ctx = canvas.getContext('2d');
  ctx.strokeStyle = '#1a1a1a';
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  var drawing = false, drew = false, last = null;

  function pos(e) {
    var rect = canvas.getBoundingClientRect();
    var p = e.touches ? e.touches[0] : e;
    return { x: p.clientX - rect.left, y: p.clientY - rect.top };
  }
  function start(e) { drawing = true; last = pos(e); e.preventDefault(); }
  function move(e) {
    if (!drawing) return;
    var p = pos(e);
    ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke();
    last = p; drew = true; e.preventDefault();
  }
  function end() { drawing = false; }

  canvas.addEventListener('mousedown', start);
  canvas.addEventListener('mousemove', move);
  window.addEventListener('mouseup', end);
  canvas.addEventListener('touchstart', start, { passive: false });
  canvas.addEventListener('touchmove', move, { passive: false });
  canvas.addEventListener('touchend', end);

  document.getElementById('sig-clear').addEventListener('click', function() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drew = false;
  });

  document.getElementById('accept-form').addEventListener('submit', function(e) {
    if (!drew) {
      e.preventDefault();
      alert('Please draw your signature before accepting.');
      return;
    }
    document.getElementById('sig-data').value = canvas.toDataURL('image/png');
  });
})();</script>`;
}

/**
 * Auto-expiring quotes (added 2026-12-17, see docs/ARCHITECTURE.md ->
 * "Auto-expiring quotes") - the background processor only ticks daily, so
 * the public page computes "is this actually expired right now" itself
 * rather than trusting the stored `status` to always be current. Purely a
 * display concern here; quotesService.ts's setQuoteStatus makes the same
 * check before actually recording an accept/decline, which is the real
 * enforcement point.
 */
const EXPIRABLE_STATUSES = new Set(["sent", "approved", "pending_approval"]);

function isEffectivelyExpired(status: string, props: Record<string, unknown>): boolean {
  if (status === "expired") return true;
  if (!EXPIRABLE_STATUSES.has(status)) return false;
  const raw = props.expiration_date;
  if (typeof raw !== "string" && typeof raw !== "number") return false;
  const parsed = new Date(raw);
  return !Number.isNaN(parsed.getTime()) && parsed.getTime() < Date.now();
}

export function renderQuotePageHtml(params: { tenantSlug: string; quoteId: string; quote: QuoteLike; lineItems: LineItemLike[] }): string {
  const props = propsOf(params.quote.properties);
  const rawStatus = String(props.status ?? "draft");
  const expired = isEffectivelyExpired(rawStatus, props);
  const status = expired ? "expired" : rawStatus;
  const rows = params.lineItems
    .map((li) => {
      const p = propsOf(li.properties);
      const discountValue = Number(p.discount_value ?? 0);
      const discountCell = discountValue > 0 ? escapeHtml(p.discount_type === "amount" ? discountValue : `${discountValue}%`) : "-";
      const taxRate = Number(p.tax_rate ?? 0);
      const taxCell = taxRate > 0 ? `${escapeHtml(taxRate)}%` : "-";
      return `<tr><td>${escapeHtml(p.product_name)}</td><td>${escapeHtml(p.quantity)}</td><td>${escapeHtml(p.unit_price)}</td><td>${discountCell}</td><td>${taxCell}</td><td>${escapeHtml(p.line_total)}</td></tr>`;
    })
    .join("");

  const base = `/public/quotes/${encodeURIComponent(params.tenantSlug)}/${encodeURIComponent(params.quoteId)}`;
  let actions = "";
  if (status === "sent") {
    actions = `<div class="accept-panel">
<form method="POST" action="${base}/respond" id="accept-form">
<input type="hidden" name="action" value="accept" />
<input type="hidden" name="signatureDataUrl" id="sig-data" />
<label for="signedByName">Type your full name</label>
<input type="text" name="signedByName" id="signedByName" required />
<label>Draw your signature</label>
<canvas id="sig-canvas" class="sig-pad" width="360" height="120"></canvas>
<button type="button" id="sig-clear" class="sig-clear">Clear</button>
<button type="submit" class="accept">Accept &amp; sign</button>
</form>
${signaturePadScript()}
</div>
<form method="POST" action="${base}/respond"><input type="hidden" name="action" value="decline" /><button type="submit" class="decline">Decline</button></form>`;
  } else if (status === "accepted" && props.signed_by_name) {
    actions = `<div class="signature-block">
<p><strong>Signed by:</strong> ${escapeHtml(props.signed_by_name)}${props.signed_at ? ` on ${escapeHtml(new Date(String(props.signed_at)).toLocaleString())}` : ""}</p>
${props.signature_image ? `<img src="${escapeHtml(props.signature_image)}" alt="Signature" />` : ""}
</div>`;
  } else if (status === "expired") {
    actions = `<p>This quote expired${props.expiration_date ? ` on ${escapeHtml(props.expiration_date)}` : ""} and can no longer be accepted or declined.</p>`;
  }

  return basePage(
    params.quote.primaryLabel ?? "Quote",
    `<h1>${escapeHtml(params.quote.primaryLabel ?? "Quote")}</h1>
<p><span class="status-badge">${escapeHtml(status)}</span>${props.expiration_date ? ` &middot; Expires ${escapeHtml(props.expiration_date)}` : ""} &middot; <a href="${base}/pdf">Download PDF</a></p>
<table>
<thead><tr><th>Item</th><th>Qty</th><th>Unit price</th><th>Discount</th><th>Tax</th><th>Line total</th></tr></thead>
<tbody>${rows}
<tr class="total-row"><td colspan="5">Total</td><td>${escapeHtml(props.total_amount ?? 0)}</td></tr>
</tbody>
</table>
${actions}`,
  );
}

export function renderQuoteResponseHtml(params: { title: string; message: string }): string {
  return basePage(params.title, `<p>${escapeHtml(params.message)}</p>`);
}
