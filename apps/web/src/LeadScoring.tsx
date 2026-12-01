import { useEffect, useState, type FormEvent } from "react";
import { api, LIST_OPERATORS, type LeadScoreDto, type ListOperator, type ScoringRuleDto } from "./api.js";
import { useObjectTypes } from "./objectTypesContext.js";

export function LeadScoring() {
  const { objectTypes } = useObjectTypes();
  const [objectTypeName, setObjectTypeName] = useState("contact");
  const [rules, setRules] = useState<ScoringRuleDto[]>([]);
  const [scores, setScores] = useState<LeadScoreDto[]>([]);
  const [propertyName, setPropertyName] = useState("");
  const [operator, setOperator] = useState<ListOperator>("equals");
  const [value, setValue] = useState("");
  const [points, setPoints] = useState(1);
  const [error, setError] = useState<string | null>(null);

  const currentProperties = objectTypes.find((t) => t.name === objectTypeName)?.properties ?? [];

  async function refresh() {
    if (!objectTypeName) return;
    try {
      const [r, s] = await Promise.all([api.listScoringRules(objectTypeName), api.getLeadScores(objectTypeName)]);
      setRules(r);
      setScores(s);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load scoring data");
    }
  }

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [objectTypeName]);

  async function createRule(e: FormEvent) {
    e.preventDefault();
    try {
      await api.createScoringRule(objectTypeName, {
        propertyName,
        operator,
        value: value || undefined,
        points,
      });
      setPropertyName("");
      setValue("");
      setPoints(1);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create rule");
    }
  }

  async function removeRule(ruleId: string) {
    await api.deleteScoringRule(ruleId);
    refresh();
  }

  return (
    <section>
      <h2>Lead scoring</h2>
      <p>
        Score is live-computed every time it's viewed, never stored - change a rule and every score updates
        immediately, no re-indexing needed.
      </p>

      <div className="inline-form">
        <select value={objectTypeName} onChange={(e) => setObjectTypeName(e.target.value)}>
          {objectTypes.map((t) => (
            <option key={t.id} value={t.name}>
              {t.label}
            </option>
          ))}
        </select>
      </div>

      <h3>Scoring rules</h3>
      <form className="inline-form" onSubmit={createRule}>
        <select value={propertyName} onChange={(e) => setPropertyName(e.target.value)} required>
          <option value="">Property...</option>
          {currentProperties.map((p) => (
            <option key={p.id} value={p.name}>
              {p.label}
            </option>
          ))}
        </select>
        <select value={operator} onChange={(e) => setOperator(e.target.value as ListOperator)}>
          {LIST_OPERATORS.map((op) => (
            <option key={op} value={op}>
              {op}
            </option>
          ))}
        </select>
        {operator !== "is_empty" && operator !== "is_not_empty" && (
          <input placeholder="Value" value={value} onChange={(e) => setValue(e.target.value)} />
        )}
        <input
          type="number"
          placeholder="Points"
          value={points}
          onChange={(e) => setPoints(Number(e.target.value))}
          required
        />
        <button type="submit" disabled={!propertyName}>
          Add rule
        </button>
      </form>
      {error && <p className="error">{error}</p>}
      <table>
        <thead>
          <tr>
            <th>Property</th>
            <th>Condition</th>
            <th>Points</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {rules.map((r) => (
            <tr key={r.id}>
              <td>{r.propertyName}</td>
              <td>
                {r.operator}
                {r.value ? ` "${r.value}"` : ""}
              </td>
              <td>{r.points > 0 ? `+${r.points}` : r.points}</td>
              <td>
                <button type="button" onClick={() => removeRule(r.id)}>
                  Remove
                </button>
              </td>
            </tr>
          ))}
          {rules.length === 0 && (
            <tr>
              <td colSpan={4}>No rules yet - every record scores 0.</td>
            </tr>
          )}
        </tbody>
      </table>

      <h3>Leaderboard</h3>
      <table>
        <thead>
          <tr>
            <th>Record</th>
            <th>Score</th>
          </tr>
        </thead>
        <tbody>
          {scores.map((s) => (
            <tr key={s.recordId}>
              <td>{s.primaryLabel ?? s.recordId}</td>
              <td>{s.score}</td>
            </tr>
          ))}
          {scores.length === 0 && (
            <tr>
              <td colSpan={2}>No records yet.</td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}
