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
}): string {
  const fields = params.properties.map(renderField).join("\n");
  const visitorField = params.visitorToken
    ? `<input type="hidden" name="visitorToken" value="${escapeHtml(params.visitorToken)}" />`
    : "";
  const utmField = params.utmSource ? `<input type="hidden" name="utmSource" value="${escapeHtml(params.utmSource)}" />` : "";

  return baseHtmlPage(
    params.formName,
    `<form method="POST" action="${escapeHtml(params.actionUrl)}">
${visitorField}
${utmField}
${fields}
<button type="submit">Submit</button>
</form>`,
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
