import { useEffect, useState } from "react";
import { api, type CustomReportDto, type DashboardDigestFrequency, type DashboardDto, type DashboardResultDto, type SavedReportDto, type UserDto } from "./api.js";
import { BreakdownChart } from "./Charts.js";

/**
 * Scheduled report/dashboard email digest (added 2026-12-14, see
 * docs/ARCHITECTURE.md -> "Scheduled report/dashboard email digest") -
 * second item from a sixth HubSpot-gap audit. Same collapsed-line-until-
 * edited shape as Forms.tsx's FormDisplayEditor.
 */
function DashboardDigestEditor({ dashboard, users, onSaved }: { dashboard: DashboardDto; users: UserDto[]; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [frequency, setFrequency] = useState<DashboardDigestFrequency | "off">(dashboard.digestFrequency ?? "off");
  const [recipientUserIds, setRecipientUserIds] = useState<string[]>(dashboard.digestRecipientUserIds);
  const [error, setError] = useState<string | null>(null);

  function startEditing() {
    setFrequency(dashboard.digestFrequency ?? "off");
    setRecipientUserIds(dashboard.digestRecipientUserIds);
    setError(null);
    setEditing(true);
  }

  function toggleRecipient(userId: string) {
    setRecipientUserIds((prev) => (prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]));
  }

  async function save() {
    try {
      await api.setDashboardDigest(dashboard.id, {
        frequency: frequency === "off" ? null : frequency,
        recipientUserIds: frequency === "off" ? [] : recipientUserIds,
      });
      setEditing(false);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save digest settings");
    }
  }

  if (!editing) {
    return (
      <p className="nova-hint">
        Email digest: {dashboard.digestFrequency ? `${dashboard.digestFrequency} to ${dashboard.digestRecipientUserIds.length} recipient(s)` : "off"}{" "}
        <button type="button" className="link-button" onClick={startEditing}>
          Change
        </button>
      </p>
    );
  }

  return (
    <div className="inline-form">
      {error && <p className="error">{error}</p>}
      <label>
        Frequency{" "}
        <select value={frequency} onChange={(e) => setFrequency(e.target.value as DashboardDigestFrequency | "off")}>
          <option value="off">Off</option>
          <option value="daily">Daily</option>
          <option value="weekly">Weekly</option>
        </select>
      </label>
      {frequency !== "off" && (
        <fieldset>
          <legend>Recipients</legend>
          {users.map((u) => (
            <label key={u.id}>
              <input type="checkbox" checked={recipientUserIds.includes(u.id)} onChange={() => toggleRecipient(u.id)} /> {u.name}
            </label>
          ))}
        </fieldset>
      )}
      <button type="button" onClick={save}>
        Save
      </button>
      <button type="button" onClick={() => setEditing(false)}>
        Cancel
      </button>
    </div>
  );
}

export function Dashboards() {
  const [dashboards, setDashboards] = useState<DashboardDto[]>([]);
  const [savedReports, setSavedReports] = useState<SavedReportDto[]>([]);
  const [customReports, setCustomReports] = useState<CustomReportDto[]>([]);
  const [users, setUsers] = useState<UserDto[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [result, setResult] = useState<DashboardResultDto | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      const [dashboardList, savedList, customList, userList] = await Promise.all([
        api.listDashboards(),
        api.listSavedReports(),
        api.listCustomReports(),
        api.listUsers(),
      ]);
      setDashboards(dashboardList);
      setSavedReports(savedList);
      setCustomReports(customList);
      setUsers(userList);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load dashboards");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  const selected = dashboards.find((d) => d.id === selectedId) ?? null;

  async function select(dashboard: DashboardDto) {
    setSelectedId(dashboard.id);
    setResult(await api.getDashboardResult(dashboard.id));
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    try {
      const created = await api.createDashboard(name);
      setName("");
      await refresh();
      await select(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create dashboard");
    }
  }

  async function toggleTile(type: "saved" | "custom", id: string) {
    if (!selected) return;
    const exists = selected.tiles.some((t) => t.type === type && t.id === id);
    const next = exists ? selected.tiles.filter((t) => !(t.type === type && t.id === id)) : [...selected.tiles, { type, id }];
    const updated = await api.setDashboardTiles(selected.id, next);
    await refresh();
    setResult(await api.getDashboardResult(updated.id));
  }

  async function remove(dashboardId: string) {
    await api.deleteDashboard(dashboardId);
    if (selectedId === dashboardId) {
      setSelectedId(null);
      setResult(null);
    }
    await refresh();
  }

  return (
    <section>
      <h2>Dashboards</h2>
      <p className="nova-hint">Pin saved or custom reports into one named view - each tile is recomputed live, never cached.</p>
      {error && <p className="error">{error}</p>}

      <form className="inline-form" onSubmit={create}>
        <input placeholder="Dashboard name" value={name} onChange={(e) => setName(e.target.value)} required />
        <button type="submit">Create dashboard</button>
      </form>

      <div className="dashboard-layout">
        <ul className="dashboard-list">
          {dashboards.map((d) => (
            <li key={d.id} className={d.id === selectedId ? "page-row-selected" : ""}>
              <button type="button" className="link-button" onClick={() => select(d)}>
                {d.name}
              </button>
              <button type="button" onClick={() => remove(d.id)}>
                Delete
              </button>
            </li>
          ))}
          {dashboards.length === 0 && <li>No dashboards yet.</li>}
        </ul>

        {selected && (
          <div className="dashboard-detail">
            <h3>{selected.name}</h3>
            <DashboardDigestEditor dashboard={selected} users={users} onSaved={refresh} />

            <h4>Pinned reports</h4>
            <ul>
              {savedReports.map((r) => (
                <li key={r.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={selected.tiles.some((t) => t.type === "saved" && t.id === r.id)}
                      onChange={() => toggleTile("saved", r.id)}
                    />{" "}
                    {r.name} ({r.objectType.label} by {r.propertyName}, count)
                  </label>
                </li>
              ))}
              {customReports.map((r) => (
                <li key={r.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={selected.tiles.some((t) => t.type === "custom" && t.id === r.id)}
                      onChange={() => toggleTile("custom", r.id)}
                    />{" "}
                    {r.name} ({r.objectType.label} by {r.groupByProperty}, {r.aggregate.toLowerCase()})
                  </label>
                </li>
              ))}
              {savedReports.length === 0 && customReports.length === 0 && (
                <li>No reports exist yet - create one under Reports first.</li>
              )}
            </ul>

            <h4>Live result</h4>
            {result && result.tiles.length === 0 && <p>No reports pinned yet.</p>}
            <div className="dashboard-tiles">
              {result?.tiles.map((tile) => (
                <div key={tile.reportId} className="object-type-card dashboard-tile">
                  <strong>{tile.name}</strong>
                  {tile.type === "saved" ? (
                    <BreakdownChart
                      chartType={tile.chartType}
                      breakdown={tile.breakdown.map((b) => ({ group: b.value, value: b.count }))}
                    />
                  ) : (
                    <BreakdownChart chartType={tile.chartType} breakdown={tile.breakdown} />
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
