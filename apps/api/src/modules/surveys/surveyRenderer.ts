import { escapeHtml } from "../../lib/html.js";
import type { SurveyQuestion } from "./surveysService.js";

function basePage(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 480px; margin: 2rem auto; padding: 0 1rem; line-height: 1.5; color: #1a1a1a; }
  form { display: flex; flex-direction: column; gap: 1.1rem; }
  label { display: flex; flex-direction: column; gap: 0.3rem; font-size: 0.9rem; }
  input, select, textarea { font: inherit; padding: 0.5rem; border: 1px solid #ccc; border-radius: 6px; }
  button { font: inherit; padding: 0.6rem 1.2rem; border: none; border-radius: 6px; background: #1a1a1a; color: #fff; cursor: pointer; }
  .nova-success { color: #1a7a3a; }
</style>
</head>
<body>
${body}
</body>
</html>`;
}

function renderQuestion(q: SurveyQuestion): string {
  const name = `q_${q.id}`;
  if (q.type === "rating") {
    const options = [1, 2, 3, 4, 5].map((n) => `<option value="${n}">${n}</option>`).join("");
    return `<label>${escapeHtml(q.text)}<select name="${escapeHtml(name)}"><option value="">Select...</option>${options}</select></label>`;
  }
  if (q.type === "nps") {
    const options = Array.from({ length: 11 }, (_, n) => `<option value="${n}">${n}</option>`).join("");
    return `<label>${escapeHtml(q.text)}<select name="${escapeHtml(name)}"><option value="">Select...</option>${options}</select><span style="font-size:0.8rem;color:#666;display:flex;justify-content:space-between;"><span>Not likely</span><span>Very likely</span></span></label>`;
  }
  if (q.type === "choice") {
    const options = (q.choices ?? []).map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
    return `<label>${escapeHtml(q.text)}<select name="${escapeHtml(name)}"><option value="">Select...</option>${options}</select></label>`;
  }
  return `<label>${escapeHtml(q.text)}<textarea name="${escapeHtml(name)}" rows="3"></textarea></label>`;
}

export function renderSurveyFormHtml(params: { surveyName: string; actionUrl: string; questions: SurveyQuestion[] }): string {
  if (params.questions.length === 0) {
    return basePage(params.surveyName, `<h1>${escapeHtml(params.surveyName)}</h1><p>This survey has no questions yet.</p>`);
  }
  const fields = params.questions.map(renderQuestion).join("\n");
  return basePage(
    params.surveyName,
    `<h1>${escapeHtml(params.surveyName)}</h1>
<form method="POST" action="${escapeHtml(params.actionUrl)}">
${fields}
<button type="submit">Submit</button>
</form>`,
  );
}

export function renderSurveyResultHtml(params: { surveyName: string; message: string }): string {
  return basePage(params.surveyName, `<p class="nova-success">${escapeHtml(params.message)}</p>`);
}
