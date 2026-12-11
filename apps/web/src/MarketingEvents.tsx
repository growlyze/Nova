import { useEffect, useState, type FormEvent } from "react";
import { api, type CrmRecordDto, type EventWithRegistrationsDto, type RegistrationStatus } from "./api.js";

const EVENT_TYPES = ["webinar", "in_person", "other"];
const REGISTRATION_STATUSES: RegistrationStatus[] = ["registered", "attended", "no_show", "cancelled"];

function EventDetail({ eventId, onChanged }: { eventId: string; onChanged: () => void }) {
  const [data, setData] = useState<EventWithRegistrationsDto | null>(null);
  const [contacts, setContacts] = useState<CrmRecordDto[]>([]);
  const [selectedContactId, setSelectedContactId] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      setData(await api.getMarketingEvent(eventId));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load event");
    }
  }

  useEffect(() => {
    load();
    api.listRecords("contact").then(setContacts).catch(() => setContacts([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId]);

  async function register(e: FormEvent) {
    e.preventDefault();
    if (!selectedContactId) return;
    try {
      await api.registerEventContact(eventId, selectedContactId);
      setSelectedContactId("");
      setError(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to register contact");
    }
  }

  async function setStatus(registrationId: string, status: RegistrationStatus) {
    try {
      await api.setRegistrationStatus(registrationId, status);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update status");
    }
  }

  async function setEventType(eventType: string) {
    try {
      await api.updateRecord("marketing_event", eventId, { event_type: eventType });
      await load();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update event type");
    }
  }

  if (!data) return <p>Loading...</p>;

  const contactName = (contactId: string) => {
    const contact = contacts.find((c) => c.id === contactId);
    return contact?.primaryLabel ?? contactId;
  };

  return (
    <div className="object-type-card">
      <strong>{data.event.primaryLabel ?? "Event"}</strong>
      <div className="inline-form">
        <select value={String(data.event.properties.event_type ?? "")} onChange={(e) => setEventType(e.target.value)}>
          <option value="">Event type...</option>
          {EVENT_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        {!!data.event.properties.url && (
          <a href={String(data.event.properties.url)} target="_blank" rel="noreferrer">
            Event link
          </a>
        )}
      </div>
      {error && <p className="error">{error}</p>}

      <table>
        <thead>
          <tr>
            <th>Contact</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {data.registrations.map((r) => (
            <tr key={r.id}>
              <td>{contactName(String(r.properties.contact_id ?? ""))}</td>
              <td>
                <select
                  value={String(r.properties.status ?? "registered")}
                  onChange={(e) => setStatus(r.id, e.target.value as RegistrationStatus)}
                >
                  {REGISTRATION_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s.replace("_", " ")}
                    </option>
                  ))}
                </select>
              </td>
            </tr>
          ))}
          {data.registrations.length === 0 && (
            <tr>
              <td colSpan={2}>No registrants yet.</td>
            </tr>
          )}
        </tbody>
      </table>

      <form className="inline-form" onSubmit={register}>
        <select value={selectedContactId} onChange={(e) => setSelectedContactId(e.target.value)} required>
          <option value="">Pick a contact...</option>
          {contacts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.primaryLabel ?? c.id}
            </option>
          ))}
        </select>
        <button type="submit" disabled={!selectedContactId}>
          Register
        </button>
      </form>
    </div>
  );
}

export function MarketingEvents() {
  const [events, setEvents] = useState<CrmRecordDto[]>([]);
  const [name, setName] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      setEvents(await api.listRecords("marketing_event"));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load events");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function create(e: FormEvent) {
    e.preventDefault();
    try {
      const created = await api.createRecord("marketing_event", { name });
      setName("");
      await refresh();
      setSelectedId(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create event");
    }
  }

  return (
    <section>
      <h2>Marketing events</h2>
      <p>Create a webinar or in-person event, register contacts, and track who actually showed up.</p>

      <h3>New event</h3>
      <form className="inline-form" onSubmit={create}>
        <input placeholder="Event name" value={name} onChange={(e) => setName(e.target.value)} required />
        <button type="submit">Create event</button>
      </form>
      {error && <p className="error">{error}</p>}

      <h3>Your events</h3>
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Type</th>
            <th>Start time</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {events.map((ev) => (
            <tr key={ev.id}>
              <td>{ev.primaryLabel ?? String(ev.properties.name ?? "")}</td>
              <td>{String(ev.properties.event_type ?? "")}</td>
              <td>{ev.properties.start_time ? new Date(String(ev.properties.start_time)).toLocaleString() : ""}</td>
              <td>
                <button type="button" onClick={() => setSelectedId(selectedId === ev.id ? null : ev.id)}>
                  {selectedId === ev.id ? "Hide" : "Manage"}
                </button>
              </td>
            </tr>
          ))}
          {events.length === 0 && (
            <tr>
              <td colSpan={4}>No events yet.</td>
            </tr>
          )}
        </tbody>
      </table>

      {selectedId && <EventDetail eventId={selectedId} onChanged={refresh} />}
    </section>
  );
}
