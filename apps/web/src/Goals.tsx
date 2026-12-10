import { useEffect, useState, type FormEvent } from "react";
import { api, type GoalDto, type UserDto } from "./api.js";

const METRIC_LABELS: Record<GoalDto["metric"], string> = {
  deals_closed_count: "Deals closed (count)",
  deals_closed_revenue: "Revenue (closed-won deals)",
  new_contacts_count: "New contacts created",
  calls_logged_count: "Calls logged",
  tasks_completed_count: "Tasks completed",
};

export function Goals() {
  const [goals, setGoals] = useState<GoalDto[]>([]);
  const [users, setUsers] = useState<UserDto[]>([]);
  const [name, setName] = useState("");
  const [metric, setMetric] = useState<GoalDto["metric"]>("deals_closed_count");
  const [targetValue, setTargetValue] = useState(10);
  const [periodStart, setPeriodStart] = useState("");
  const [periodEnd, setPeriodEnd] = useState("");
  const [assignedUserId, setAssignedUserId] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      setGoals(await api.listGoals());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load goals");
    }
  }

  useEffect(() => {
    refresh();
    api.listUsers().then(setUsers).catch(() => setUsers([]));
  }, []);

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!periodStart || !periodEnd) {
      setError("Period start and end are required");
      return;
    }
    try {
      await api.createRecord("goal", {
        name,
        metric,
        target_value: targetValue,
        period_start: periodStart,
        period_end: periodEnd,
        ...(assignedUserId ? { assigned_user_id: assignedUserId } : {}),
      });
      setName("");
      setTargetValue(10);
      setPeriodStart("");
      setPeriodEnd("");
      setAssignedUserId("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create goal");
    }
  }

  async function remove(goalId: string) {
    try {
      await api.deleteRecord("goal", goalId);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete goal");
    }
  }

  function userName(userId: string | null): string {
    if (!userId) return "Whole team";
    return users.find((u) => u.id === userId)?.name ?? "Unknown user";
  }

  return (
    <section>
      <h2>Goals</h2>
      <p>
        Set a target for a rep (or the whole team) over a date range - deals closed, revenue, new contacts, calls logged, or
        tasks completed. Progress is computed live from your actual records, never a stale cached counter.
      </p>

      <h3>New goal</h3>
      <form className="inline-form" onSubmit={create}>
        <input placeholder="Name (e.g. Q1 New Business)" value={name} onChange={(e) => setName(e.target.value)} required />
        <select value={metric} onChange={(e) => setMetric(e.target.value as GoalDto["metric"])}>
          {Object.entries(METRIC_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <input
          type="number"
          min={0}
          step="any"
          placeholder="Target"
          value={targetValue}
          onChange={(e) => setTargetValue(Number(e.target.value))}
        />
        <input type="date" value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} required />
        <input type="date" value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} required />
        <select value={assignedUserId} onChange={(e) => setAssignedUserId(e.target.value)}>
          <option value="">Whole team</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </select>
        <button type="submit">Create goal</button>
      </form>
      {error && <p className="error">{error}</p>}

      <h3>Your goals</h3>
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Metric</th>
            <th>Assigned to</th>
            <th>Period</th>
            <th>Progress</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {goals.map((g) => (
            <tr key={g.id}>
              <td>{g.name}</td>
              <td>{METRIC_LABELS[g.metric] ?? g.metric}</td>
              <td>{userName(g.assignedUserId)}</td>
              <td>
                {g.periodStart} &rarr; {g.periodEnd}
              </td>
              <td>
                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                  <div style={{ background: "#eee", borderRadius: "4px", width: "120px", height: "10px", overflow: "hidden" }}>
                    <div
                      style={{
                        width: `${g.progressPercent}%`,
                        background: g.progressPercent >= 100 ? "#2e7d32" : "#1565c0",
                        height: "100%",
                      }}
                    />
                  </div>
                  <span>
                    {g.currentValue} / {g.targetValue} ({g.progressPercent}%)
                  </span>
                </div>
              </td>
              <td>
                <button type="button" onClick={() => remove(g.id)}>
                  Delete
                </button>
              </td>
            </tr>
          ))}
          {goals.length === 0 && (
            <tr>
              <td colSpan={6}>No goals yet - create one above to start tracking progress.</td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}
