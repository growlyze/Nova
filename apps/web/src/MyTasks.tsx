import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, type CrmRecordDto } from "./api.js";
import { useObjectTypes } from "./objectTypesContext.js";
import { useSession } from "./session.js";

type Bucket = "overdue" | "due_today" | "upcoming" | "completed" | "all";

const BUCKET_LABELS: Record<Bucket, string> = {
  overdue: "Overdue",
  due_today: "Due today",
  upcoming: "Upcoming",
  completed: "Completed",
  all: "All",
};

interface TaskRow {
  record: CrmRecordDto;
  originLabel: string | null;
  originHref: string | null;
}

interface OriginRef {
  objectTypeId: string;
  recordId: string;
  primaryLabel: string | null;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function bucketOf(task: CrmRecordDto): Exclude<Bucket, "all"> {
  if (task.properties.status === "completed") return "completed";
  const dueDate = typeof task.properties.due_date === "string" ? task.properties.due_date : null;
  if (!dueDate) return "upcoming";
  const today = todayIso();
  if (dueDate < today) return "overdue";
  if (dueDate === today) return "due_today";
  return "upcoming";
}

/**
 * Cross-record "My Tasks" queue (added 2026-12-07) - the single highest-
 * value item requiring a new top-level surface found in this session's
 * HubSpot engagement-channels audit. Before this, a task was only
 * discoverable on whatever record it was logged from (via Associations) -
 * there was no cross-record view of "everything I need to do today",
 * which is a core daily HubSpot workflow.
 *
 * Not new data or a new backend endpoint - `task` is already an ordinary
 * generic object type (see seedDefaults.ts), so this is purely a saved
 * view/filter over the existing generic list endpoint
 * (`GET /records/task` with a property-condition filter), exactly like
 * every tenant-defined List already does. No per-object-type branching:
 * this reads `task`'s own seeded properties (`status`, `due_date`,
 * `assigned_to_user_id`) the same way any other object's properties are
 * read anywhere else in this app.
 *
 * "My Tasks" = tasks whose `assigned_to_user_id` is the current user -
 * `assigned_to_user_id` (FieldType.USER) is task's real, already-seeded
 * assignee property, so this uses it directly rather than falling back to
 * `createdBy` (a weaker proxy that would also be wrong semantically: a
 * task someone else logged and assigned to you should show up here even
 * though you didn't create it). A task nobody has assigned yet correctly
 * does not show up in anyone's "My Tasks" - same as HubSpot.
 */
export function MyTasks() {
  const { me } = useSession();
  const { objectTypes, getById } = useObjectTypes();
  const [tasks, setTasks] = useState<CrmRecordDto[] | null>(null);
  // Deliberately NOT resolved to a label/href at fetch time - objectTypes
  // may still be loading when this runs (this page can be a fresh
  // navigation target, same as any other route), and resolving against a
  // stale, empty getById() closure would silently produce no link. Storing
  // the raw origin + its objectTypeId instead and resolving inside the
  // `rows` memo below means it reacts correctly once objectTypes arrives.
  const [origins, setOrigins] = useState<Record<string, OriginRef | null>>({});
  const [bucket, setBucket] = useState<Bucket>("overdue");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .listRecords("task", {
        filter: { match: "all", conditions: [{ property: "assigned_to_user_id", operator: "equals", value: me.userId }] },
        take: 200,
      })
      .then((result) => {
        if (cancelled) return;
        setTasks(result);
        // One associations lookup per task to resolve "what record is this
        // about" - a personal task queue is small (tens, not thousands), so
        // this N+1 is the same acceptable tradeoff DataQuality.tsx's
        // per-property auto-scan already makes rather than a new bespoke
        // backend join.
        Promise.all(
          result.map(async (task) => {
            const assocs = await api.listAssociations("task", task.id);
            const origin = assocs.find((a) => a.toRecordId === task.id)?.fromRecord;
            if (!origin) return [task.id, null] as const;
            return [task.id, { objectTypeId: origin.objectTypeId, recordId: origin.id, primaryLabel: origin.primaryLabel }] as const;
          }),
        ).then((entries) => {
          if (!cancelled) setOrigins(Object.fromEntries(entries));
        });
      })
      .catch((err) => !cancelled && setError(err instanceof Error ? err.message : "Failed to load tasks"));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.userId]);

  const rows: TaskRow[] = useMemo(() => {
    if (!tasks) return [];
    return tasks
      .filter((t) => bucket === "all" || bucketOf(t) === bucket)
      .sort((a, b) => String(a.properties.due_date ?? "9999").localeCompare(String(b.properties.due_date ?? "9999")))
      .map((record) => {
        const origin = origins[record.id];
        if (!origin) return { record, originLabel: null, originHref: null };
        const originType = getById(origin.objectTypeId);
        return {
          record,
          originLabel: origin.primaryLabel ?? originType?.label ?? "Record",
          originHref: originType ? `/objects/${originType.name}/${origin.recordId}` : null,
        };
      });
    // objectTypes itself (not just getById, a new closure every render) is
    // the real dependency - it's what changes once the context finishes
    // loading, which is what getById reads from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, origins, bucket, objectTypes]);

  const counts = useMemo(() => {
    const result: Record<Bucket, number> = { overdue: 0, due_today: 0, upcoming: 0, completed: 0, all: tasks?.length ?? 0 };
    for (const t of tasks ?? []) result[bucketOf(t)]++;
    return result;
  }, [tasks]);

  async function markComplete(taskId: string) {
    await api.updateRecord("task", taskId, { status: "completed" });
    setTasks((prev) => prev?.map((t) => (t.id === taskId ? { ...t, properties: { ...t.properties, status: "completed" } } : t)) ?? null);
  }

  return (
    <section>
      <h2>My tasks</h2>
      <p className="nova-hint">Tasks assigned to you across every record - the same cross-record queue HubSpot shows on its Tasks home.</p>
      {error && <p className="error">{error}</p>}

      <div className="view-tabs">
        {(["overdue", "due_today", "upcoming", "completed", "all"] as Bucket[]).map((b) => (
          <button key={b} type="button" className={bucket === b ? "view-tab active" : "view-tab"} onClick={() => setBucket(b)}>
            <span className="view-tab-label">
              {BUCKET_LABELS[b]} ({counts[b]})
            </span>
          </button>
        ))}
      </div>

      {tasks === null && <p>Loading...</p>}
      {tasks !== null && rows.length === 0 && <p className="empty-state">Nothing here.</p>}
      {tasks !== null && rows.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Subject</th>
              <th>Due date</th>
              <th>Related to</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map(({ record, originLabel, originHref }) => (
              <tr key={record.id}>
                <td>{record.primaryLabel ?? String(record.properties.subject ?? "Untitled task")}</td>
                <td>{typeof record.properties.due_date === "string" ? record.properties.due_date : "-"}</td>
                <td>{originHref ? <Link to={originHref}>{originLabel}</Link> : (originLabel ?? "-")}</td>
                <td>
                  {record.properties.status !== "completed" && (
                    <button type="button" onClick={() => markComplete(record.id)}>
                      Mark complete
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
