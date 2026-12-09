import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, CALL_OUTCOMES, CALL_OUTCOME_LABELS, type CallOutcome, type CrmRecordDto, type ListDto } from "./api.js";
import { useObjectTypes } from "./objectTypesContext.js";

/**
 * Power dialer (added 2026-12-09, see docs/ARCHITECTURE.md -> "Power
 * dialer") - dials straight through a list's records one after another,
 * instead of Calling.tsx's one-number-at-a-time form. Reuses the existing
 * two-leg click-to-call (placeCall rings the rep's own phone first, then
 * bridges) for each number in turn rather than building a second calling
 * integration - there's no live-in-browser auto-connect (that needs the
 * Twilio Voice SDK, which this app doesn't have), so "dial next" here
 * means "ring my phone again for the next contact," not a seamless
 * auto-advance. Session state (queue position, current call) is plain
 * component state, not persisted - same scope as HubSpot's own dialer
 * session, which doesn't survive a page reload either.
 */
export function PowerDialer() {
  const [searchParams, setSearchParams] = useSearchParams();
  const listId = searchParams.get("listId");
  const [lists, setLists] = useState<ListDto[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.listLists().then(setLists).catch((err) => setError(err instanceof Error ? err.message : "Failed to load lists"));
  }, []);

  function pickList(id: string) {
    setSearchParams(id ? { listId: id } : {});
  }

  if (!listId) {
    return (
      <section>
        <h2>Power dialer</h2>
        <p className="nova-hint">
          Dial straight through a list, one contact after another, logging each call's outcome as you go. Make sure
          calling is <Link to="/calling">connected and your own number is set</Link> first.
        </p>
        {error && <p className="error">{error}</p>}
        <div className="settings-section">
          <h3>Pick a list to dial</h3>
          <select onChange={(e) => pickList(e.target.value)} defaultValue="">
            <option value="" disabled>
              Choose a list...
            </option>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} ({l.objectTypeLabel})
              </option>
            ))}
          </select>
          {lists.length === 0 && <p className="nova-hint">No lists yet - create one under Lists first.</p>}
        </div>
      </section>
    );
  }

  const list = lists.find((l) => l.id === listId);
  if (!list) {
    return (
      <section>
        <h2>Power dialer</h2>
        <p>Loading...</p>
      </section>
    );
  }

  return <DialerSession list={list} onExit={() => pickList("")} />;
}

function DialerSession({ list, onExit }: { list: ListDto; onExit: () => void }) {
  const { getByName } = useObjectTypes();
  const objectType = getByName(list.objectTypeName);
  const [queue, setQueue] = useState<CrmRecordDto[] | null>(null);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [calling, setCalling] = useState(false);
  const [activeCallId, setActiveCallId] = useState<string | null>(null);
  const [activeCallStatus, setActiveCallStatus] = useState<string | null>(null);
  const [dialedCount, setDialedCount] = useState(0);

  const phoneProperty = objectType?.properties.find((p) => p.fieldType === "PHONE")?.name;

  useEffect(() => {
    setQueue(null);
    setIndex(0);
    setActiveCallId(null);
    setActiveCallStatus(null);
    setDialedCount(0);
    if (!phoneProperty) return;
    api
      .getListRecords(list.id)
      .then((records) =>
        setQueue(records.filter((r) => typeof r.properties[phoneProperty] === "string" && r.properties[phoneProperty])),
      )
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load list records"));
  }, [list.id, phoneProperty]);

  // Polls (rather than any push mechanism - this app has none) every 2s
  // while a call is in flight, for up to a minute - covers "rep never
  // answers their own phone," the one way this would otherwise hang forever.
  useEffect(() => {
    if (!activeCallId) return;
    let cancelled = false;
    let elapsed = 0;
    const interval = setInterval(async () => {
      elapsed += 2000;
      try {
        const calls = await api.listCallActivities();
        const call = calls.find((c) => c.id === activeCallId);
        if (cancelled || !call) return;
        setActiveCallStatus(call.status);
        if (["COMPLETED", "FAILED", "NO_ANSWER"].includes(call.status) || elapsed >= 60_000) {
          clearInterval(interval);
        }
      } catch {
        // Transient - next tick may succeed, no need to surface this.
      }
    }, 2000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [activeCallId]);

  if (!objectType || queue === null) {
    return (
      <section>
        <h2>Power dialer</h2>
        <p>Loading...</p>
      </section>
    );
  }

  if (!phoneProperty) {
    return (
      <section>
        <h2>Power dialer</h2>
        <p className="error">{list.objectTypeLabel} has no phone-type property - nothing to dial here.</p>
        <button type="button" className="btn-secondary" onClick={onExit}>
          Pick another list
        </button>
      </section>
    );
  }

  const done = index >= queue.length;

  if (done) {
    return (
      <section>
        <h2>Power dialer - {list.name}</h2>
        <div className="settings-section">
          <h3>Done</h3>
          <p>
            {queue.length === 0
              ? "No records in this list have a phone number."
              : `Dialed ${dialedCount} of ${queue.length} contacts in this list.`}
          </p>
          <button type="button" onClick={onExit}>
            Pick another list
          </button>
        </div>
      </section>
    );
  }

  const current = queue[index];

  async function startCall() {
    setError(null);
    setCalling(true);
    setActiveCallStatus(null);
    try {
      const call = await api.placeCall(String(current.properties[phoneProperty as string]), current.id);
      setActiveCallId(call.id);
      setActiveCallStatus(call.status);
      setDialedCount((n) => n + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to place call");
    } finally {
      setCalling(false);
    }
  }

  function advance() {
    setActiveCallId(null);
    setActiveCallStatus(null);
    setIndex((i) => i + 1);
  }

  async function setOutcomeAndAdvance(outcome: CallOutcome) {
    if (activeCallId) {
      try {
        await api.setCallOutcome(activeCallId, outcome);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to save outcome");
        return;
      }
    }
    advance();
  }

  return (
    <section>
      <h2>Power dialer - {list.name}</h2>
      <p className="nova-hint">
        Contact {index + 1} of {queue.length}
      </p>
      {error && <p className="error">{error}</p>}
      <div className="settings-section power-dialer-card">
        <h3>{current.primaryLabel ?? "(no name)"}</h3>
        <p>
          <Link to={`/objects/${list.objectTypeName}/${current.id}`} target="_blank" rel="noreferrer">
            View full record
          </Link>
        </p>
        <p className="power-dialer-phone">{String(current.properties[phoneProperty])}</p>

        {!activeCallId ? (
          <button type="button" onClick={startCall} disabled={calling}>
            {calling ? "Calling..." : "Call"}
          </button>
        ) : (
          <>
            <p className="nova-hint">Status: {activeCallStatus ?? "..."} - check your own phone to connect.</p>
            <div className="power-dialer-outcomes">
              {CALL_OUTCOMES.map((o) => (
                <button key={o} type="button" className="btn-secondary" onClick={() => setOutcomeAndAdvance(o)}>
                  {CALL_OUTCOME_LABELS[o]}
                </button>
              ))}
            </div>
          </>
        )}

        <div className="power-dialer-actions">
          <button type="button" className="btn-secondary" onClick={advance}>
            Skip
          </button>
          <button type="button" className="btn-danger-link" onClick={onExit}>
            End session
          </button>
        </div>
      </div>
    </section>
  );
}
