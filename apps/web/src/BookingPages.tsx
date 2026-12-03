import { useEffect, useState, type FormEvent } from "react";
import { api, type BookingPageDto, type UserDto } from "./api.js";

// Full IANA zone list from the browser, not a hardcoded shortlist - same
// source bookingPageRenderer.ts uses server-side.
const ALL_TIMEZONES = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : ["UTC"];
const BROWSER_TIMEZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

export function BookingPages() {
  const [pages, setPages] = useState<BookingPageDto[]>([]);
  const [users, setUsers] = useState<UserDto[]>([]);
  const [name, setName] = useState("");
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [hostTimezone, setHostTimezone] = useState(BROWSER_TIMEZONE);
  const [rotationUserIds, setRotationUserIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      setPages(await api.listBookingPages());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load booking pages");
    }
  }

  useEffect(() => {
    refresh();
    api.listUsers().then(setUsers).catch(() => setUsers([]));
  }, []);

  function userLabel(userId: string): string {
    const user = users.find((u) => u.id === userId);
    return user ? user.name || user.email : userId;
  }

  function toggleRotationUser(userId: string) {
    setRotationUserIds((prev) => (prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]));
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.createBookingPage({ name, durationMinutes, hostTimezone, rotationUserIds });
      setName("");
      setDurationMinutes(30);
      setRotationUserIds([]);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create booking page");
    }
  }

  async function remove(pageId: string) {
    await api.deleteBookingPage(pageId);
    refresh();
  }

  async function changeTimezone(pageId: string, tz: string) {
    try {
      await api.updateBookingPageTimezone(pageId, tz);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update timezone");
    }
  }

  return (
    <section>
      <h2>Meeting booking pages</h2>
      <p>
        Checks your own connected <a href="/calendar">Google Calendar</a> for availability (connect it there first
        if you haven't). Share the booking link, or embed it the same way as a lead-capture form - your 9am-5pm
        business hours are anchored to the page's host timezone below; a visitor sees times converted to their own.
      </p>

      <h3>New booking page</h3>
      <form className="inline-form" onSubmit={create}>
        <input placeholder="Name (e.g. 30-min intro call)" value={name} onChange={(e) => setName(e.target.value)} required />
        <input
          type="number"
          min={5}
          max={480}
          value={durationMinutes}
          onChange={(e) => setDurationMinutes(Number(e.target.value))}
        />
        <span>minutes</span>
        <select value={hostTimezone} onChange={(e) => setHostTimezone(e.target.value)}>
          {ALL_TIMEZONES.map((tz) => (
            <option key={tz} value={tz}>
              {tz}
            </option>
          ))}
        </select>
        <button type="submit">Create booking page</button>
      </form>
      <fieldset className="rotation-hosts">
        <legend>Round-robin between</legend>
        <p>Leave all unchecked to keep this page single-host (booked by you).</p>
        {users.map((u) => (
          <label key={u.id} className="checkbox-field">
            <input
              type="checkbox"
              checked={rotationUserIds.includes(u.id)}
              onChange={() => toggleRotationUser(u.id)}
            />
            {u.name || u.email}
          </label>
        ))}
      </fieldset>
      {error && <p className="error">{error}</p>}

      <h3>Your booking pages</h3>
      {pages.map((p) => (
        <div key={p.id} className="object-type-card">
          <strong>
            {p.name} <span className="property-type">({p.durationMinutes} min)</span>
          </strong>
          {p.rotationUserIds && p.rotationUserIds.length > 0 && (
            <p>Rotates between: {p.rotationUserIds.map(userLabel).join(", ")}</p>
          )}
          <p>
            <a href={p.bookingUrl} target="_blank" rel="noreferrer">
              Open booking link
            </a>{" "}
            &middot;{" "}
            <button type="button" onClick={() => remove(p.id)}>
              Delete
            </button>
          </p>
          <label>
            Business-hours timezone
            <select value={p.hostTimezone} onChange={(e) => changeTimezone(p.id, e.target.value)}>
              {ALL_TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </label>
          <label>
            Embed snippet
            <textarea
              readOnly
              rows={2}
              className="embed-snippet"
              value={`<iframe src="${p.bookingUrl}" width="100%" height="520" frameborder="0"></iframe>`}
              onClick={(e) => (e.target as HTMLTextAreaElement).select()}
            />
          </label>
        </div>
      ))}
      {pages.length === 0 && <p>No booking pages yet.</p>}
    </section>
  );
}
