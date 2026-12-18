import { useEffect, useState } from "react";
import { api, CALL_OUTCOMES, CALL_OUTCOME_LABELS, type CallActivityDto, type CallAnalyticsDto, type CallOutcome } from "./api.js";

function formatTalkTime(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0 ? `${hours}h ${minutes}m` : minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
}

export function Calling() {
  const [calls, setCalls] = useState<CallActivityDto[]>([]);
  const [analytics, setAnalytics] = useState<CallAnalyticsDto | null>(null);
  const [toNumber, setToNumber] = useState("");
  const [myNumber, setMyNumber] = useState("");
  const [savingNumber, setSavingNumber] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [playingCallId, setPlayingCallId] = useState<string | null>(null);
  const [recordingUrl, setRecordingUrl] = useState<string | null>(null);

  function refresh() {
    api.listCallActivities().then(setCalls).catch((err) => setError(err instanceof Error ? err.message : "Failed to load"));
    api.getCallAnalytics().then(setAnalytics).catch(() => setAnalytics(null));
  }
  useEffect(refresh, []);
  useEffect(() => {
    api.getMyCallingNumber().then((r) => setMyNumber(r.callForwardingNumber ?? ""));
  }, []);
  // Revoke the previous recording's object URL whenever a new one is
  // played (or the page unmounts) - same cleanup Quotes.tsx's PDF download
  // does for its own createObjectURL, just kept alive across clicks here
  // instead of being revoked immediately after use.
  useEffect(() => {
    return () => {
      if (recordingUrl) URL.revokeObjectURL(recordingUrl);
    };
  }, [recordingUrl]);

  async function playRecording(callId: string) {
    setError(null);
    try {
      const blob = await api.getCallRecording(callId);
      if (recordingUrl) URL.revokeObjectURL(recordingUrl);
      setRecordingUrl(URL.createObjectURL(blob));
      setPlayingCallId(callId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load recording");
    }
  }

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

      {analytics && analytics.totalCalls > 0 && (
        <div className="object-type-card">
          <strong>Call analytics</strong>
          <p>
            {analytics.totalCalls} total calls &middot; {analytics.recordedCallCount} recorded &middot; {formatTalkTime(analytics.totalTalkTimeSeconds)} total talk time
          </p>
          <table>
            <thead>
              <tr>
                <th>Outcome</th>
                <th>Count</th>
              </tr>
            </thead>
            <tbody>
              {CALL_OUTCOMES.map((o) => (
                <tr key={o}>
                  <td>{CALL_OUTCOME_LABELS[o]}</td>
                  <td>{analytics.outcomeCounts[o]}</td>
                </tr>
              ))}
              <tr>
                <td>Not set</td>
                <td>{analytics.outcomeCounts.not_set}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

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
            <th>Recording</th>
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
              <td>
                {c.recordingUrl ? (
                  playingCallId === c.id && recordingUrl ? (
                    <audio controls autoPlay src={recordingUrl} style={{ maxWidth: 220 }} />
                  ) : (
                    <button type="button" onClick={() => playRecording(c.id)}>
                      Play recording
                    </button>
                  )
                ) : (
                  "-"
                )}
              </td>
            </tr>
          ))}
          {calls.length === 0 && (
            <tr>
              <td colSpan={8}>No calls yet.</td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}
