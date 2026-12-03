import { useEffect, useState, type FormEvent } from "react";
import { api, type SurveyDto, type SurveyQuestionDto, type SurveyQuestionType, type SurveyResultsDto } from "./api.js";

function emptyQuestion(type: SurveyQuestionType): SurveyQuestionDto {
  return { id: crypto.randomUUID(), text: "", type, choices: type === "choice" ? [] : undefined };
}

function SurveyEditor({ survey, onChanged }: { survey: SurveyDto; onChanged: () => void }) {
  const [questions, setQuestions] = useState<SurveyQuestionDto[]>(survey.questions);
  const [results, setResults] = useState<SurveyResultsDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setQuestions(survey.questions);
  }, [survey]);

  async function loadResults() {
    try {
      setResults(await api.getSurveyResults(survey.id));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load results");
    }
  }

  useEffect(() => {
    loadResults();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [survey.id]);

  function updateQuestion(index: number, next: SurveyQuestionDto) {
    setQuestions((prev) => prev.map((q, i) => (i === index ? next : q)));
  }

  function removeQuestion(index: number) {
    setQuestions((prev) => prev.filter((_, i) => i !== index));
  }

  async function save() {
    try {
      await api.setSurveyQuestions(survey.id, questions);
      setError(null);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save questions");
    }
  }

  return (
    <div className="object-type-card">
      <strong>{survey.name}</strong>
      <p>
        <a href={survey.publicUrl} target="_blank" rel="noreferrer">
          Open shareable survey link
        </a>
      </p>
      {error && <p className="error">{error}</p>}

      {questions.map((q, i) => (
        <div key={q.id} className="inline-form">
          <input placeholder="Question text" value={q.text} onChange={(e) => updateQuestion(i, { ...q, text: e.target.value })} />
          <select value={q.type} onChange={(e) => updateQuestion(i, { ...q, type: e.target.value as SurveyQuestionType })}>
            <option value="text">Text</option>
            <option value="rating">Rating (1-5)</option>
            <option value="choice">Multiple choice</option>
            <option value="nps">NPS (0-10)</option>
          </select>
          {q.type === "choice" && (
            <input
              placeholder="Choices, comma-separated"
              value={(q.choices ?? []).join(", ")}
              onChange={(e) => updateQuestion(i, { ...q, choices: e.target.value.split(",").map((c) => c.trim()).filter(Boolean) })}
            />
          )}
          <button type="button" onClick={() => removeQuestion(i)}>
            Remove
          </button>
        </div>
      ))}

      <div className="inline-form">
        <button type="button" onClick={() => setQuestions((prev) => [...prev, emptyQuestion("text")])}>
          + Add question
        </button>
        <button type="button" onClick={save}>
          Save questions
        </button>
      </div>

      {results && (
        <>
          <h4>Results ({results.totalResponses} responses)</h4>
          {results.questions.map((q) => (
            <div key={q.questionId}>
              <strong>{q.text}</strong>
              {q.type === "rating" && (
                <p>
                  Average: {q.average?.toFixed(2) ?? "n/a"} ({q.responseCount} responses)
                  {q.csatScore != null && <> &middot; CSAT: {q.csatScore}% satisfied (4-5)</>}
                </p>
              )}
              {q.type === "nps" && (
                <div>
                  <p>
                    <strong>NPS score: {q.npsScore ?? "n/a"}</strong> ({q.responseCount} responses)
                  </p>
                  {q.responseCount > 0 && (
                    <div className="nps-bar">
                      <div className="nps-segment nps-detractors" style={{ width: `${((q.detractors ?? 0) / q.responseCount) * 100}%` }} />
                      <div className="nps-segment nps-passives" style={{ width: `${((q.passives ?? 0) / q.responseCount) * 100}%` }} />
                      <div className="nps-segment nps-promoters" style={{ width: `${((q.promoters ?? 0) / q.responseCount) * 100}%` }} />
                    </div>
                  )}
                  <p className="nova-hint">
                    Detractors: {q.detractors ?? 0} &middot; Passives: {q.passives ?? 0} &middot; Promoters: {q.promoters ?? 0}
                  </p>
                </div>
              )}
              {q.type === "choice" && (
                <ul className="property-list">
                  {(q.breakdown ?? []).map((b) => (
                    <li key={b.value}>
                      {b.value}: {b.count}
                    </li>
                  ))}
                </ul>
              )}
              {q.type === "text" && (
                <ul className="property-list">
                  {(q.textAnswers ?? []).map((a, i) => (
                    <li key={i}>{a}</li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </>
      )}
    </div>
  );
}

export function Surveys() {
  const [surveys, setSurveys] = useState<SurveyDto[]>([]);
  const [name, setName] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      setSurveys(await api.listSurveys());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load surveys");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  const selected = surveys.find((s) => s.id === selectedId) ?? null;

  async function create(e: FormEvent) {
    e.preventDefault();
    try {
      const survey = await api.createSurvey(name);
      setName("");
      await refresh();
      setSelectedId(survey.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create survey");
    }
  }

  async function remove(surveyId: string) {
    await api.deleteSurvey(surveyId);
    if (selectedId === surveyId) setSelectedId(null);
    refresh();
  }

  // Quick-start (added 2026-12-03, part of the NPS/CSAT preset) - a CSAT
  // survey is still just an ordinary one-question "rating" survey (see
  // surveysService.ts's getSurveyResults for the csatScore math that
  // applies to any rating question), so this just saves the few clicks of
  // creating one from scratch with sensible wording already filled in.
  async function createCsatQuickStart() {
    try {
      const survey = await api.createSurvey("Customer satisfaction (CSAT)");
      await api.setSurveyQuestions(survey.id, [
        { id: crypto.randomUUID(), text: "How satisfied are you with your experience?", type: "rating" },
      ]);
      await refresh();
      setSelectedId(survey.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create CSAT survey");
    }
  }

  return (
    <section>
      <h2>Surveys</h2>

      <form className="inline-form" onSubmit={create}>
        <input placeholder="Survey name" value={name} onChange={(e) => setName(e.target.value)} required />
        <button type="submit">Create survey</button>
        <button type="button" onClick={createCsatQuickStart}>
          New CSAT survey
        </button>
      </form>
      {error && <p className="error">{error}</p>}

      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Questions</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {surveys.map((s) => (
            <tr key={s.id}>
              <td>{s.name}</td>
              <td>{s.questions.length}</td>
              <td>
                <button type="button" onClick={() => setSelectedId(selectedId === s.id ? null : s.id)}>
                  {selectedId === s.id ? "Hide" : "Manage"}
                </button>
                <button type="button" onClick={() => remove(s.id)}>
                  Delete
                </button>
              </td>
            </tr>
          ))}
          {surveys.length === 0 && (
            <tr>
              <td colSpan={3}>No surveys yet.</td>
            </tr>
          )}
        </tbody>
      </table>

      {selected && <SurveyEditor survey={selected} onChanged={refresh} />}
    </section>
  );
}
