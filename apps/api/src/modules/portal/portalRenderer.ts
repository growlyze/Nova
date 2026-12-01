import { escapeHtml } from "../../lib/html.js";

function basePage(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 480px; margin: 2rem auto; padding: 0 1rem; line-height: 1.5; color: #1a1a1a; }
  form { display: flex; flex-direction: column; gap: 0.9rem; }
  input, textarea { font: inherit; padding: 0.5rem; border: 1px solid #ccc; border-radius: 6px; }
  button { font: inherit; padding: 0.6rem 1.2rem; border: none; border-radius: 6px; background: #1a1a1a; color: #fff; cursor: pointer; }
  ul { padding-left: 1.2rem; }
  h2 { margin-top: 2rem; }
  .reply { padding: 0.6rem 0.8rem; border-radius: 6px; margin-bottom: 0.6rem; }
  .reply-customer { background: #eef4ff; }
  .reply-staff { background: #f3f3f3; }
  .reply-meta { font-size: 0.8rem; color: #666; }
</style>
</head>
<body>
${body}
</body>
</html>`;
}

export function renderRequestLinkPageHtml(params: { tenantSlug: string; notice?: string }): string {
  return basePage(
    "Sign in",
    `<h1>Sign in</h1>
${params.notice ? `<p>${escapeHtml(params.notice)}</p>` : ""}
<form method="POST" action="/public/portal/${encodeURIComponent(params.tenantSlug)}/request-link">
<label>Email<input type="email" name="email" required /></label>
<button type="submit">Email me a sign-in link</button>
</form>`,
  );
}

function propsOf(p: unknown): Record<string, unknown> {
  return p && typeof p === "object" ? (p as Record<string, unknown>) : {};
}

export function renderPortalHomeHtml(params: {
  tenantSlug: string;
  contact: { primaryLabel: string | null; properties: unknown };
  tickets: { id: string; primaryLabel: string | null; properties: unknown }[];
  quotes: { id: string; primaryLabel: string | null; properties: unknown }[];
}): string {
  const name = params.contact.primaryLabel ?? String(propsOf(params.contact.properties).first_name ?? "there");
  const base = `/public/portal/${encodeURIComponent(params.tenantSlug)}`;

  const ticketItems = params.tickets
    .map(
      (t) =>
        `<li><a href="${base}/tickets/${t.id}">${escapeHtml(t.primaryLabel ?? String(propsOf(t.properties).subject ?? "(no subject)"))}</a> - ${escapeHtml(String(propsOf(t.properties).priority ?? ""))}</li>`,
    )
    .join("\n");
  const quoteItems = params.quotes
    .map((q) => `<li>${escapeHtml(q.primaryLabel ?? String(propsOf(q.properties).name ?? ""))} - ${escapeHtml(String(propsOf(q.properties).status ?? ""))}</li>`)
    .join("\n");

  return basePage(
    "Your account",
    `<h1>Welcome, ${escapeHtml(name)}</h1>
<h2>Your tickets</h2>
<ul>${ticketItems || "<li>No tickets yet.</li>"}</ul>
<p><a href="${base}/tickets/new">File a new ticket</a></p>
<h2>Your quotes</h2>
<ul>${quoteItems || "<li>No quotes yet.</li>"}</ul>`,
  );
}

export function renderNewTicketFormHtml(params: { tenantSlug: string; error?: string }): string {
  const base = `/public/portal/${encodeURIComponent(params.tenantSlug)}`;
  return basePage(
    "File a new ticket",
    `<h1>File a new ticket</h1>
${params.error ? `<p class="error">${escapeHtml(params.error)}</p>` : ""}
<form method="POST" action="${base}/tickets">
<label>Subject<input type="text" name="subject" required /></label>
<label>Description<textarea name="description" rows="4"></textarea></label>
<button type="submit">Submit</button>
</form>
<p><a href="${base}/home">Back to your account</a></p>`,
  );
}

export function renderPortalTicketDetailHtml(params: {
  tenantSlug: string;
  ticket: { id: string; primaryLabel: string | null; properties: unknown };
  replies: { id: string; properties: unknown; createdAt: Date }[];
  error?: string;
}): string {
  const base = `/public/portal/${encodeURIComponent(params.tenantSlug)}`;
  const ticketProps = propsOf(params.ticket.properties);
  const subject = params.ticket.primaryLabel ?? String(ticketProps.subject ?? "(no subject)");

  const replyItems = params.replies
    .map((r) => {
      const rp = propsOf(r.properties);
      const isCustomer = rp.author_type === "customer";
      return `<div class="reply ${isCustomer ? "reply-customer" : "reply-staff"}">
<div class="reply-meta">${escapeHtml(String(rp.author_name ?? (isCustomer ? "You" : "Support")))} &middot; ${escapeHtml(r.createdAt.toLocaleString())}</div>
<div>${escapeHtml(String(rp.body ?? ""))}</div>
</div>`;
    })
    .join("\n");

  return basePage(
    subject,
    `<p><a href="${base}/home">&larr; Back to your account</a></p>
<h1>${escapeHtml(subject)}</h1>
${ticketProps.description ? `<p>${escapeHtml(String(ticketProps.description))}</p>` : ""}
<h2>Replies</h2>
${replyItems || "<p>No replies yet.</p>"}
${params.error ? `<p class="error">${escapeHtml(params.error)}</p>` : ""}
<form method="POST" action="${base}/tickets/${params.ticket.id}/replies">
<label>Add a reply<textarea name="body" rows="3" required></textarea></label>
<button type="submit">Send reply</button>
</form>`,
  );
}

export function renderPortalMessageHtml(message: string): string {
  return basePage("Sign in", `<p>${escapeHtml(message)}</p>`);
}
