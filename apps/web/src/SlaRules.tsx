import { useEffect, useState, type FormEvent } from "react";
import { api, LIST_OPERATORS, type ListOperator, type SlaRuleDto } from "./api.js";
import { useObjectTypes } from "./objectTypesContext.js";

export function SlaRules() {
  const { objectTypes } = useObjectTypes();
  const [objectTypeName, setObjectTypeName] = useState("ticket");
  const [rules, setRules] = useState<SlaRuleDto[]>([]);
  const [name, setName] = useState("");
  const [conditionProperty, setConditionProperty] = useState("");
  const [conditionOperator, setConditionOperator] = useState<ListOperator>("equals");
  const [conditionValue, setConditionValue] = useState("");
  const [thresholdHours, setThresholdHours] = useState(24);
  const [actionProperty, setActionProperty] = useState("");
  const [actionValue, setActionValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  const currentProperties = objectTypes.find((t) => t.name === objectTypeName)?.properties ?? [];

  async function refresh() {
    if (!objectTypeName) return;
    try {
      setRules(await api.listSlaRules(objectTypeName));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load SLA rules");
    }
  }

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [objectTypeName]);

  async function create(e: FormEvent) {
    e.preventDefault();
    try {
      await api.createSlaRule(objectTypeName, {
        name,
        conditionProperty,
        conditionOperator,
        conditionValue: conditionValue || undefined,
        thresholdHours,
        actionProperty,
        actionValue,
      });
      setName("");
      setConditionValue("");
      setActionValue("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create rule");
    }
  }

  async function toggleActive(rule: SlaRuleDto) {
    await api.setSlaRuleActive(rule.id, !rule.isActive);
    refresh();
  }

  async function remove(ruleId: string) {
    await api.deleteSlaRule(ruleId);
    refresh();
  }

  return (
    <section>
      <h2>SLA automation</h2>
      <p>
        Checked by a background job every 5 minutes, not instantly - this is time-based ("still open after N
        hours"), unlike workflows which react to an event the moment it happens.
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

      <h3>New rule</h3>
      <form className="inline-form" onSubmit={create}>
        <input placeholder="Rule name" value={name} onChange={(e) => setName(e.target.value)} required />
        <select value={conditionProperty} onChange={(e) => setConditionProperty(e.target.value)} required>
          <option value="">If property...</option>
          {currentProperties.map((p) => (
            <option key={p.id} value={p.name}>
              {p.label}
            </option>
          ))}
        </select>
        <select value={conditionOperator} onChange={(e) => setConditionOperator(e.target.value as ListOperator)}>
          {LIST_OPERATORS.map((op) => (
            <option key={op} value={op}>
              {op}
            </option>
          ))}
        </select>
        {conditionOperator !== "is_empty" && conditionOperator !== "is_not_empty" && (
          <input placeholder="Value" value={conditionValue} onChange={(e) => setConditionValue(e.target.value)} />
        )}
        <span>for more than</span>
        <input
          type="number"
          min={1}
          value={thresholdHours}
          onChange={(e) => setThresholdHours(Number(e.target.value))}
        />
        <span>hours, set</span>
        <select value={actionProperty} onChange={(e) => setActionProperty(e.target.value)} required>
          <option value="">property...</option>
          {currentProperties.map((p) => (
            <option key={p.id} value={p.name}>
              {p.label}
            </option>
          ))}
        </select>
        <span>to</span>
        <input placeholder="Value" value={actionValue} onChange={(e) => setActionValue(e.target.value)} required />
        <button type="submit" disabled={!conditionProperty || !actionProperty}>
          Create rule
        </button>
      </form>
      {error && <p className="error">{error}</p>}

      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Condition</th>
            <th>Threshold</th>
            <th>Action</th>
            <th>Active</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {rules.map((r) => (
            <tr key={r.id}>
              <td>{r.name}</td>
              <td>
                {r.conditionProperty} {r.conditionOperator} {r.conditionValue ?? ""}
              </td>
              <td>{r.thresholdHours}h</td>
              <td>
                {r.actionProperty} = {r.actionValue}
              </td>
              <td>
                <input type="checkbox" checked={r.isActive} onChange={() => toggleActive(r)} />
              </td>
              <td>
                <button type="button" onClick={() => remove(r.id)}>
                  Remove
                </button>
              </td>
            </tr>
          ))}
          {rules.length === 0 && (
            <tr>
              <td colSpan={6}>No SLA rules yet.</td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}
