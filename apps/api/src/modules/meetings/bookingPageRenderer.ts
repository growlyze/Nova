import { escapeHtml, safeUrl } from "../../lib/html.js";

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
  label { display: flex; flex-direction: column; gap: 0.3rem; font-size: 0.9rem; }
  input, select { font: inherit; padding: 0.5rem; border: 1px solid #ccc; border-radius: 6px; }
  button { font: inherit; padding: 0.6rem 1.2rem; border: none; border-radius: 6px; background: #1a1a1a; color: #fff; cursor: pointer; }
  .nova-form-success { color: #1a7a3a; }
  .nova-form-error { color: #b3261e; }
  p.nova-hint { font-size: 0.85rem; color: #666; }
</style>
</head>
<body>
${body}
</body>
</html>`;
}

// Full IANA zone list from the runtime, not a hardcoded shortlist - Node
// has shipped this since 18, no extra dependency.
const ALL_TIMEZONES = Intl.supportedValuesOf("timeZone");

function formatSlot(iso: string, timeZone: string): string {
  return new Date(iso).toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  });
}

function timeZoneAbbreviation(timeZone: string): string {
  const part = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "short" })
    .formatToParts(new Date())
    .find((p) => p.type === "timeZoneName");
  return part?.value ?? timeZone;
}

function renderTimezoneOptions(selectedTz: string): string {
  return ALL_TIMEZONES.map(
    (tz) => `<option value="${escapeHtml(tz)}"${tz === selectedTz ? " selected" : ""}>${escapeHtml(tz)}</option>`,
  ).join("");
}

/**
 * Auto-detects the visitor's local timezone with a tiny inline script and
 * reloads once with `?tz=...` set - progressive enhancement only. With JS
 * off (or on first paint before it runs), the page still works: slots show
 * in whatever `timeZone` the server picked (UTC by default) and the
 * `<select>` below lets a visitor change it manually, no-JS, via a plain
 * GET form submit. Only emitted when the URL doesn't already carry `tz`,
 * so it can never loop.
 */
function autoDetectScript(): string {
  return `<script>(function(){try{var tz=Intl.DateTimeFormat().resolvedOptions().timeZone;if(tz&&location.search.indexOf('tz=')===-1){var u=new URL(location.href);u.searchParams.set('tz',tz);location.replace(u.toString());}}catch(e){}})();</script>`;
}

export function renderBookingPageHtml(params: {
  pageName: string;
  actionUrl: string;
  slots: { startISO: string }[];
  timeZone: string;
  tzParamPresent: boolean;
}): string {
  const tzForm = `<form method="GET" class="nova-tz-form">
<label>Timezone<select name="tz">${renderTimezoneOptions(params.timeZone)}</select></label>
<button type="submit">Update</button>
</form>`;
  const script = params.tzParamPresent ? "" : autoDetectScript();

  if (params.slots.length === 0) {
    return basePage(
      params.pageName,
      `<h1>${escapeHtml(params.pageName)}</h1>${tzForm}<p>No available times in the next 7 days. Please check back later.</p>${script}`,
    );
  }

  const options = params.slots
    .map((s) => `<option value="${escapeHtml(s.startISO)}">${escapeHtml(formatSlot(s.startISO, params.timeZone))}</option>`)
    .join("");

  return basePage(
    params.pageName,
    `<h1>${escapeHtml(params.pageName)}</h1>
${tzForm}
<p class="nova-hint">Times shown in ${escapeHtml(timeZoneAbbreviation(params.timeZone))} (${escapeHtml(params.timeZone)}).</p>
<form method="POST" action="${escapeHtml(params.actionUrl)}">
<label>Pick a time<select name="startISO" required>${options}</select></label>
<label>Your name<input type="text" name="name" required /></label>
<label>Your email<input type="email" name="email" required /></label>
<button type="submit">Book meeting</button>
</form>
${script}`,
  );
}

export function renderBookingResultHtml(params: { pageName: string; message: string; isError: boolean; eventUrl?: string }): string {
  const link = params.eventUrl ? ` <a href="${safeUrl(params.eventUrl)}">View in calendar</a>` : "";
  return basePage(
    params.pageName,
    `<p class="${params.isError ? "nova-form-error" : "nova-form-success"}">${escapeHtml(params.message)}${params.isError ? "" : link}</p>`,
  );
}
