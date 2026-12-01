import { useEffect, useState } from "react";
import { api, type CalendarEventDto, type CalendarStatusDto } from "./api.js";

/** Reads the one-shot "?calendar=connected|denied|error" query param the
 * OAuth callback redirects back with, shows it once, then strips it from the
 * URL so a page refresh doesn't re-show a stale result. */
function useCalendarRedirectResult(): string | null {
  const [result] = useState(() => new URLSearchParams(window.location.search).get("calendar"));
  useEffect(() => {
    if (result) {
      const url = new URL(window.location.href);
      url.searchParams.delete("calendar");
      window.history.replaceState({}, "", url.toString());
    }
  }, [result]);
  return result;
}

export function Calendar() {
  const redirectResult = useCalendarRedirectResult();
  const [status, setStatus] = useState<CalendarStatusDto | null>(null);
  const [events, setEvents] = useState<CalendarEventDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [summary, setSummary] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");

  async function refresh() {
    try {
      const s = await api.getCalendarStatus();
      setStatus(s);
      if (s.connected) {
        setEvents(await api.listCalendarEvents());
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load calendar status");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function connect() {
    const { url } = await api.getCalendarAuthUrl();
    window.location.href = url;
  }

  async function disconnect() {
    setBusy(true);
    try {
      await api.disconnectCalendar();
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to disconnect");
    } finally {
      setBusy(false);
    }
  }

  async function createEvent(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.createCalendarEvent({
        summary,
        startISO: new Date(start).toISOString(),
        endISO: new Date(end).toISOString(),
      });
      setSummary("");
      setStart("");
      setEnd("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create event");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <h2>Calendar</h2>
      {redirectResult === "connected" && <p>Google Calendar connected.</p>}
      {redirectResult === "denied" && <p className="error">Google Calendar connection was cancelled.</p>}
      {redirectResult === "error" && <p className="error">Something went wrong connecting Google Calendar.</p>}
      {error && <p className="error">{error}</p>}

      {!status ? null : !status.connected ? (
        <button type="button" onClick={connect}>
          Connect Google Calendar
        </button>
      ) : (
        <>
          <p>
            Connected as <strong>{status.googleEmail}</strong>.{" "}
            <button type="button" onClick={disconnect} disabled={busy}>
              Disconnect
            </button>
          </p>

          <form onSubmit={createEvent} className="inline-form">
            <input placeholder="Event title" value={summary} onChange={(e) => setSummary(e.target.value)} required />
            <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} required />
            <input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} required />
            <button type="submit" disabled={busy}>
              Create event
            </button>
          </form>

          <table>
            <thead>
              <tr>
                <th>Title</th>
                <th>Start</th>
                <th>End</th>
                <th>Link</th>
              </tr>
            </thead>
            <tbody>
              {events.map((ev) => (
                <tr key={ev.id}>
                  <td>{ev.summary}</td>
                  <td>{new Date(ev.start).toLocaleString()}</td>
                  <td>{new Date(ev.end).toLocaleString()}</td>
                  <td>
                    <a href={ev.htmlLink} target="_blank" rel="noreferrer">
                      open
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
