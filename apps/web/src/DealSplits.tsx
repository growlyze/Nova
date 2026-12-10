import { useEffect, useState, type FormEvent } from "react";
import { api, type CrmRecordDto, type UserDto } from "./api.js";
import { formatMoney } from "./money.js";

/**
 * Deal splits (added 2026-12-10, see dealSplitsService.ts) - credits a
 * deal's amount across multiple reps. Mounted unconditionally on every
 * record's detail page, same self-hiding pattern as CompanyHierarchy.tsx,
 * and only renders for "deal".
 */
export function DealSplits({
  objectType,
  recordId,
  dealAmount,
  dealCurrency,
}: {
  objectType: string;
  recordId: string;
  dealAmount: number;
  dealCurrency: string | null;
}) {
  const isDeal = objectType === "deal";
  const [splits, setSplits] = useState<CrmRecordDto[] | null>(null);
  const [users, setUsers] = useState<UserDto[]>([]);
  const [repUserId, setRepUserId] = useState("");
  const [percent, setPercent] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function load() {
    if (!isDeal) return;
    try {
      setSplits(await api.listDealSplits(recordId));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load splits");
    }
  }

  useEffect(() => {
    load();
    if (isDeal) api.listUsers().then(setUsers).catch(() => setUsers([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDeal, recordId]);

  async function addSplit(e: FormEvent) {
    e.preventDefault();
    const pct = Number(percent);
    if (!repUserId || !Number.isFinite(pct) || pct <= 0) return;
    try {
      await api.addDealSplit(recordId, { repUserId, percent: pct });
      setRepUserId("");
      setPercent("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add split");
    }
  }

  async function removeSplit(splitId: string) {
    try {
      await api.removeDealSplit(recordId, splitId);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove split");
    }
  }

  async function recalculate() {
    try {
      setSplits(await api.recalculateDealSplits(recordId));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to recalculate splits");
    }
  }

  if (!isDeal) return null;

  const nameById = new Map(users.map((u) => [u.id, u.name]));
  const allocatedPercent = (splits ?? []).reduce((sum, s) => sum + (Number(s.properties.percent) || 0), 0);

  return (
    <div className="deal-splits">
      <div className="deal-splits-header">
        <h3>Deal splits</h3>
        <button type="button" onClick={recalculate}>
          Recalculate
        </button>
      </div>
      <p className="nova-hint">Credits this deal's amount across multiple reps. {Math.round(allocatedPercent * 100) / 100}% allocated.</p>

      {error && <p className="error">{error}</p>}

      {splits === null ? (
        <p className="nova-hint">Loading...</p>
      ) : splits.length === 0 ? (
        <p className="nova-hint">No splits yet - the full amount is unattributed.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Rep</th>
              <th>Percent</th>
              <th>Amount</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {splits.map((s) => (
              <tr key={s.id}>
                <td>{nameById.get(String(s.properties.rep_user_id)) ?? String(s.properties.rep_user_id)}</td>
                <td>{Number(s.properties.percent)}%</td>
                <td>{formatMoney(Number(s.properties.amount) || 0, dealCurrency)}</td>
                <td>
                  <button type="button" onClick={() => removeSplit(s.id)}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <form className="inline-form" onSubmit={addSplit}>
        <select value={repUserId} onChange={(e) => setRepUserId(e.target.value)}>
          <option value="">Select a rep...</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </select>
        <input
          type="number"
          min="0.01"
          max="100"
          step="0.01"
          placeholder="Percent"
          value={percent}
          onChange={(e) => setPercent(e.target.value)}
        />
        <button type="submit" disabled={!repUserId || !percent}>
          Add split
        </button>
      </form>
      {dealAmount > 0 && percent && Number(percent) > 0 && (
        <p className="nova-hint">≈ {formatMoney((Number(percent) / 100) * dealAmount, dealCurrency)}</p>
      )}
    </div>
  );
}
