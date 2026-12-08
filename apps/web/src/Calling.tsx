import { useEffect, useState } from "react";
import { api, CALL_OUTCOMES, CALL_OUTCOME_LABELS, type CallActivityDto, type CallOutcome } from "./api.js";

export function Calling() {
  const [calls, setCalls] = useState<CallActivityDto[]>([]);
  const [toNumber, setToNumber] = useState("");
  const [myNumber, setMyNumber] = useState("");
  const [savingNumber, setSavingNumber] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function refresh() {
    api.listCallActivities().then(setCalls).catch((err) => setError(err instanceof Error ? err.message : "Failed to load"));
  }
  useEffect(refresh, []);
  useEffect(() => {
    api.getMyCallingNumber().then((r) => setMyNumber(r.callForwardingNumber ?? ""));
  }, []);

  async function saveMyNumber(e: React.FormEvent) {
    e.preventDefault();
    setSavingNumber(true);
    setError(null);
    try {
      await api.setMyCallingNumber(myNumber || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save your number");
    } finally {
      setSavingNumber(false);
    }
  }

  async function updateOutcome(callId: string, outcome: string) {
    try {
      await api.setCallOutcome(callId, (outcome || null) as CallOutcome | null);
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to set outcome");
    }
  }

  async function call(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api.placeCall(toNumber);
      setToNumber("");
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to place call");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <h2>Calling</h2>
      <p className="nova-hint">Enable calling under Settings &rarr; Account first - no account or API keys needed, a number is provisioned for you.</p>
      {error && <p className="error">{error}</p>}

      <form onSubmit={saveMyNumber} className="inline-form">
        <label>
          Your phone (rings first, then connects you)
          <input placeholder="+15551234567" value={myNumber} onChange={(e) => setMyNumber(e.target.value)} />
        </label>
        <button type="submit" disabled={savingNumber}>
          {savingNumber ? "Saving..." : "Save my number"}
        </button>
      </form>

      <form onSubmit={call} className="inline-form">
        <input placeholder="+15551234567" value={toNumber} onChange={(e) => setToNumber(e.target.value)} required />
        <button type="submit" disabled={busy}>
          Call
        </button>
      </form>

      <table>
        <thead>
          <tr>
            <th>Direction</th>
            <th>From</th>
            <th>To</th>
            <th>Status</th>
            <th>Outcome</th>
            <th>Duration</th>
            <th>When</th>
          </tr>
        </thead>
        <tbody>
          {calls.map((c) => (
            <tr key={c.id}>
              <td>{c.direction}</td>
              <td>{c.fromNumber}</td>
              <td>{c.toNumber}</td>
              <td>{c.status}</td>
              <td>
                <select value={c.outcome ?? ""} onChange={(e) => updateOutcome(c.id, e.target.value)}>
                  <option value="">-</option>
                  {CALL_OUTCOMES.map((o) => (
                    <option key={o} value={o}>
                      {CALL_OUTCOME_LABELS[o]}
                    </option>
                  ))}
                </select>
              </td>
              <td>{c.durationSeconds ?? "-"}</td>
              <td>{new Date(c.createdAt).toLocaleString()}</td>
            </tr>
          ))}
          {calls.length === 0 && (
            <tr>
              <td colSpan={7}>No calls yet.</td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}
