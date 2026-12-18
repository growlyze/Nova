import { escapeHtml } from "../../lib/html.js";

interface PropertyLike {
  name: string;
  label: string;
  fieldType: string;
  isRequired: boolean;
  options?: unknown;
}

function choicesOf(options: unknown): string[] {
  if (options && typeof options === "object" && Array.isArray((options as { choices?: unknown }).choices)) {
    return (options as { choices: string[] }).choices;
  }
  return [];
}

function inputTypeFor(fieldType: string): string {
  switch (fieldType) {
    case "NUMBER":
      return "number";
    case "DATE":
      return "date";
    case "DATETIME":
      return "datetime-local";
    case "EMAIL":
      return "email";
    case "PHONE":
      return "tel";
    case "URL":
      return "url";
    default:
      return "text";
  }
}

function renderField(prop: PropertyLike): string {
  const required = prop.isRequired ? "required" : "";
  if (prop.fieldType === "ENUM") {
    const choices = choicesOf(prop.options);
    const options = choices.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
    return `<label>${escapeHtml(prop.label)}<select name="${escapeHtml(prop.name)}" ${required}><option value="">Select...</option>${options}</select></label>`;
  }
  if (prop.fieldType === "BOOLEAN") {
    return `<label class="nova-form-checkbox"><input type="checkbox" name="${escapeHtml(prop.name)}" value="true" /> ${escapeHtml(prop.label)}</label>`;
  }
  return `<label>${escapeHtml(prop.label)}<input type="${inputTypeFor(prop.fieldType)}" name="${escapeHtml(prop.name)}" ${required} /></label>`;
}

interface FieldRuleLike {
  fieldName: string;
  showWhen: { property: string; operator: "equals" | "not_equals" | "is_not_empty" | "is_empty"; value?: string };
}

/** Client-side mirror of leadFormsService.ts's evaluateFieldVisibility -
 * there's no round-trip to the server while a visitor is filling the form
 * out, so the same showWhen semantics are duplicated here as vanilla JS to
 * toggle field wrappers live. submitLeadForm re-applies the real check
 * server-side regardless, so this script is UX only, never the source of
 * truth. */
function fieldRulesScript(fieldRules: FieldRuleLike[]): string {
  const rulesJson = JSON.stringify(fieldRules).replace(/</g, "\\u003c");
  return `<script>
(function () {
  var rules = ${rulesJson};
  var form = document.currentScript.closest("form");
  var ruleByField = {};
  rules.forEach(function (r) { ruleByField[r.fieldName] = r; });

  function getValue(name) {
    var el = form.elements[name];
    if (!el) return "";
    if (el.type === "checkbox") return el.checked ? (el.value || "true") : "";
    return el.value || "";
  }

  function isVisible(name, cache) {
    if (Object.prototype.hasOwnProperty.call(cache, name)) return cache[name];
    var rule = ruleByField[name];
    if (!rule) { cache[name] = true; return true; }
    var triggerVisible = isVisible(rule.showWhen.property, cache);
    var raw = triggerVisible ? getValue(rule.showWhen.property) : "";
    var visible;
    switch (rule.showWhen.operator) {
      case "equals": visible = raw === rule.showWhen.value; break;
      case "not_equals": visible = raw !== rule.showWhen.value; break;
      case "is_not_empty": visible = raw !== ""; break;
      case "is_empty": visible = raw === ""; break;
      default: visible = true;
    }
    cache[name] = visible;
    return visible;
  }

  function update() {
    var cache = {};
    Object.keys(ruleByField).forEach(function (name) {
      var visible = isVisible(name, cache);
      var wrapper = form.querySelector('[data-field="' + name + '"]');
      if (wrapper) wrapper.style.display = visible ? "" : "none";
    });
  }

  form.addEventListener("input", update);
  form.addEventListener("change", update);
  update();
})();
</script>`;
}

export function renderLeadFormHtml(params: {
  formName: string;
  actionUrl: string;
  properties: PropertyLike[];
  /** Round-trips the website-tracking visitor id (if the embedding page's
   * tracking script stamped one onto this form's iframe src - see
   * lib/trackingScript.ts) through to the POST submission as a hidden
   * field, so submitLeadForm can de-anonymize this visitor - see
   * trackingService.ts's identifyVisitor. Absent for a form loaded without
   * the tracking script on the same page; that's a normal, unidentified
   * submission, not an error. */
  visitorToken?: string;
  /** Same iframe-src-stamping mechanism as visitorToken above - a direct,
   * form-level source fallback for a newly created Contact when no visitor
   * history exists yet. See leadFormsService.ts's submitLeadForm. */
  utmSource?: string;
  /** Conditional/dependent field visibility rules - see
   * leadFormsService.ts's FieldRule. Drives fieldRulesScript below; absent
   * or empty means every field is always visible (no script injected). */
  fieldRules?: FieldRuleLike[] | null;
  /** Honeypot spam protection (added 2026-12-19, see
   * docs/ARCHITECTURE.md -> "Honeypot spam protection for lead forms") -
   * leadFormsService.ts's honeypotFieldNameFor(formId). Rendered as a
   * visually-hidden (not display:none/hidden - some bots skip those)
   * input a real visitor never sees or fills in; publicLeadFormRoutes.ts
   * drops the submission if it comes back non-empty. */
  honeypotFieldName: string;
}): string {
  const fields = params.properties.map((p) => `<div data-field="${escapeHtml(p.name)}">${renderField(p)}</div>`).join("\n");
  const visitorField = params.visitorToken
    ? `<input type="hidden" name="visitorToken" value="${escapeHtml(params.visitorToken)}" />`
    : "";
  const utmField = params.utmSource ? `<input type="hidden" name="utmSource" value="${escapeHtml(params.utmSource)}" />` : "";
  const script = params.fieldRules && params.fieldRules.length > 0 ? fieldRulesScript(params.fieldRules) : "";
  const honeypotField = `<div class="nova-form-hp" aria-hidden="true"><label>Leave this field blank<input type="text" name="${escapeHtml(params.honeypotFieldName)}" tabindex="-1" autocomplete="off" /></label></div>`;

  return baseHtmlPage(
    params.formName,
    `<form method="POST" action="${escapeHtml(params.actionUrl)}">
${visitorField}
${utmField}
${honeypotField}
${fields}
<button type="submit">Submit</button>
</form>
${script}`,
  );
}

export function renderLeadFormResultHtml(params: { formName: string; message: string; isError: boolean }): string {
  return baseHtmlPage(params.formName, `<p class="${params.isError ? "nova-form-error" : "nova-form-success"}">${escapeHtml(params.message)}</p>`);
}

function baseHtmlPage(title: string, body: string): string {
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
  .nova-form-checkbox { flex-direction: row; align-items: center; }
  .nova-form-hp { position: absolute; left: -9999px; top: -9999px; width: 1px; height: 1px; overflow: hidden; }
  button { font: inherit; padding: 0.6rem 1.2rem; border: none; border-radius: 6px; background: #1a1a1a; color: #fff; cursor: pointer; }
  .nova-form-success { color: #1a7a3a; }
  .nova-form-error { color: #b3261e; }
</style>
</head>
<body>
${body}
</body>
</html>`;
}
