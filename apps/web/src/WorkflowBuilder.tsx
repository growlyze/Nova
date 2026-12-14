import { Fragment, useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  api,
  LIST_OPERATORS,
  type CrmRecordDto,
  type EmailSequenceDto,
  type ListDto,
  type ListFilterCondition,
  type ListFilterConfig,
  type ListOperator,
  type ScopeConfigDto,
  type TeamDto,
  type UserDto,
  type WorkflowActionDto,
  type WorkflowBranchArmDto,
  type WorkflowDto,
  type WorkflowRunDetailDto,
  type WorkflowRunStatsDto,
  type WorkflowRunStatus,
  type WorkflowRunStepStatus,
  type WorkflowRunSummaryDto,
} from "./api.js";
import { useObjectTypes } from "./objectTypesContext.js";

const ACTION_TYPES = [
  "update_property",
  "create_record",
  "create_association",
  "send_email",
  "call_webhook",
  "run_code",
  "send_slack_message",
  "delay",
  "branch",
  "enroll_in_sequence",
  "rotate_owner",
  "register_for_marketing_event",
] as const;
type ActionType = (typeof ACTION_TYPES)[number];

const ACTION_META: Record<ActionType, { label: string; icon: string; description: string }> = {
  update_property: { label: "Update a property", icon: "✏️", description: "Set a property on this record (or an associated one) to a new value." },
  create_record: { label: "Create a record", icon: "➕", description: "Create a new record of any object type, with properties you choose." },
  create_association: { label: "Create an association", icon: "\u{1F517}", description: "Link this record to another existing record." },
  send_email: { label: "Send an email", icon: "✉️", description: "Send an email, with {{property}} placeholders filled from this record." },
  call_webhook: { label: "Call a webhook", icon: "\u{1F310}", description: "POST this record's data to an external URL." },
  run_code: { label: "Run custom code", icon: "\u{1F4BB}", description: "Run a small sandboxed script against this record's properties." },
  send_slack_message: {
    label: "Send a Slack message",
    icon: "\u{1F4AC}",
    description: "Post a message, with {{property}} placeholders filled from this record, to your connected Slack channel.",
  },
  delay: {
    label: "Delay",
    icon: "\u{23F1}\u{FE0F}",
    description: "Pause this workflow run for a number of hours before running the next step.",
  },
  branch: {
    label: "Branch",
    icon: "\u{1F500}",
    description: "Split into multiple paths - each later step can be assigned to run on only one path.",
  },
  enroll_in_sequence: {
    label: "Enroll in a sequence",
    icon: "\u{1F4E7}",
    description: "Enroll this record in one of your active email sequences.",
  },
  rotate_owner: {
    label: "Rotate record to owner",
    icon: "\u{1F3AF}",
    description: "Assign this record's owner from a team or a list of people, round robin, random, or by whoever has the fewest.",
  },
  register_for_marketing_event: {
    label: "Register for marketing event",
    icon: "\u{1F39F}\u{FE0F}",
    description: "Register this contact for one of your marketing events (webinars, in-person events).",
  },
};

/** Multi-path branching (added 2026-12-10, see docs/ARCHITECTURE.md ->
 * "Workflow branching") - every path declared by every "branch" step
 * currently in this workflow, labeled with that step's own position so two
 * branch steps' paths aren't ambiguous in the dropdown. Shared by
 * WorkflowActionCard (to show which path a step belongs to) and
 * ActionEditorPanel (to offer them as options). */
function collectBranchArms(actions: WorkflowActionDto[]): { armId: string; stepNumber: number; arm: WorkflowBranchArmDto }[] {
  return actions.flatMap((a, i) => {
    if (a.actionType !== "branch") return [];
    const arms = ((a.config as { arms?: WorkflowBranchArmDto[] }).arms ?? []);
    return arms.map((arm) => ({ armId: arm.id, stepNumber: i + 1, arm }));
  });
}

const TRIGGER_EVENT_LABELS: Record<string, string> = {
  record_created: "a record is created",
  property_changed: "a property changes",
  association_created: "an association is created",
  list_membership_changed: "list membership changes",
  email_opened: "an email is opened",
  email_clicked: "an email link is clicked",
  call_logged: "a call is logged",
  sms_received: "an SMS is received",
  date_reached: "a date property is reached",
};

/** "day(s) before/on/after <property>", from a date_reached trigger's
 * {propertyName, offsetDays} config - shared by the trigger-node summary
 * below. */
function describeDateTrigger(config: Record<string, unknown>): string {
  const offsetDays = Number(config.offsetDays) || 0;
  const property = String(config.propertyName ?? "");
  if (offsetDays === 0) return `on the day of "${property}"`;
  return `${Math.abs(offsetDays)} day(s) ${offsetDays < 0 ? "before" : "after"} "${property}"`;
}

function describeConfig(actionType: string, config: Record<string, unknown>): string {
  switch (actionType) {
    case "update_property":
      return `Set ${config.propertyName} to "${String(config.value)}"`;
    case "create_record":
      return `Create a new ${config.objectTypeName}`;
    case "create_association":
      return `Associate with this ${config.toObjectType} record as "${config.label}"`;
    case "send_email":
      return `Email: "${config.subject}"`;
    case "call_webhook":
      return `POST to ${config.url}`;
    case "run_code":
      return "Run custom code";
    case "send_slack_message":
      return `Slack: "${config.template}"`;
    case "delay":
      return `Wait ${config.durationHours}h`;
    case "branch": {
      const arms = (config.arms as WorkflowBranchArmDto[] | undefined) ?? [];
      return arms.length ? `Paths: ${arms.map((a) => a.label || "(untitled)").join(", ")}` : "No paths configured yet";
    }
    case "enroll_in_sequence":
      return `Enroll in sequence "${config.sequenceName ?? config.sequenceId}"`;
    case "rotate_owner": {
      const strategyLabel =
        config.strategy === "random" ? "randomly" : config.strategy === "load_balanced" ? "to whoever has the fewest" : "round robin";
      const rules = config.rules as { label: string }[] | undefined;
      if (rules && rules.length > 0) {
        return `Rotate owner (${strategyLabel}) by territory: ${rules.map((r) => r.label || "(untitled)").join(", ")}`;
      }
      const poolLabel = config.teamName ? `team "${String(config.teamName)}"` : `${(config.userNames as string[] | undefined)?.length ?? 0} people`;
      return `Rotate owner (${strategyLabel}) across ${poolLabel}`;
    }
    case "register_for_marketing_event":
      return `Register for event "${config.eventName ?? config.eventId}"`;
    default:
      return actionType;
  }
}

function describeArmCondition(condition: ListFilterCondition | null): string {
  if (!condition) return "always (default path)";
  const value = condition.value !== undefined && condition.value !== null ? ` "${String(condition.value)}"` : "";
  return `if ${condition.property} ${condition.operator}${value}`;
}

/**
 * The real visual workflow builder (added 2026-12-02, replacing an inline
 * "pick a type from one giant dropdown, fill in every field at once" form -
 * see docs/ARCHITECTURE.md -> "Visual workflow builder"). A connected
 * vertical canvas: trigger card, a line, each action as its own card, drag
 * to reorder. Adding/editing a step is a two-stage flow - pick the action
 * type from an icon grid first (skipped when editing, since the type is
 * already fixed), then a focused form for just that type - rather than one
 * form with every action type's fields and a bare type dropdown at the top.
 *
 * Reordering calls api.reorderWorkflowActions on drop - optimistic (updates
 * local state immediately) with a rollback to the server's own order on
 * failure, same "assume it worked, correct if not" posture already used
 * elsewhere (contact timeline, etc. don't do this, but drag-reorder
 * specifically needs to feel instant, same reasoning BlockList.tsx's
 * CMS-builder drag-drop doesn't need a round-trip to redraw the page).
 */
export function WorkflowBuilder() {
  const { workflowId } = useParams<{ workflowId: string }>();
  const navigate = useNavigate();
  const { objectTypes } = useObjectTypes();
  const [workflow, setWorkflow] = useState<WorkflowDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState("");
  const [editingName, setEditingName] = useState(false);
  const [tab, setTab] = useState<"builder" | "history" | "settings">("builder");

  // null = canvas only; otherwise the add/edit panel is open.
  const [editor, setEditor] = useState<{ mode: "new" | "edit"; actionId?: string } | null>(null);
  const [pickedType, setPickedType] = useState<ActionType | null>(null);

  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const [lists, setLists] = useState<ListDto[]>([]);

  useEffect(() => {
    api.listLists().then(setLists).catch(() => setLists([]));
  }, []);

  async function refresh() {
    if (!workflowId) return;
    try {
      const w = await api.getWorkflow(workflowId);
      setWorkflow(w);
      setNameDraft(w.name);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load workflow");
    }
  }

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workflowId]);

  async function saveName() {
    if (!workflow || !nameDraft.trim() || nameDraft === workflow.name) {
      setEditingName(false);
      return;
    }
    try {
      await api.renameWorkflow(workflow.id, nameDraft.trim());
      setEditingName(false);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to rename workflow");
    }
  }

  async function toggleActive() {
    if (!workflow) return;
    await api.setWorkflowActive(workflow.id, !workflow.isActive);
    await refresh();
  }

  async function removeAction(actionId: string) {
    if (!workflow) return;
    if (!window.confirm("Remove this step?")) return;
    await api.removeWorkflowAction(workflow.id, actionId);
    await refresh();
  }

  async function drop(targetIndex: number) {
    if (!workflow || dragIndex === null || dragIndex === targetIndex) {
      setDragIndex(null);
      setOverIndex(null);
      return;
    }
    const reordered = [...workflow.actions];
    const [moved] = reordered.splice(dragIndex, 1);
    reordered.splice(targetIndex, 0, moved);
    setWorkflow({ ...workflow, actions: reordered }); // optimistic
    setDragIndex(null);
    setOverIndex(null);
    try {
      await api.reorderWorkflowActions(workflow.id, reordered.map((a) => a.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reorder steps");
      await refresh(); // roll back to the server's real order
    }
  }

  if (error && !workflow) return <p className="error">{error}</p>;
  if (!workflow) return <p>Loading...</p>;

  const triggerType = objectTypes.find((t) => t.name === workflow.triggerObjectType);

  return (
    <section>
      <Link to="/automation/workflows">&larr; Back to workflows</Link>

      <div className="workflow-header">
        {editingName ? (
          <input
            autoFocus
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            onBlur={saveName}
            onKeyDown={(e) => e.key === "Enter" && saveName()}
          />
        ) : (
          <h2 onClick={() => setEditingName(true)} title="Click to rename" className="workflow-title-editable">
            {workflow.name}
          </h2>
        )}
        <button type="button" onClick={toggleActive} className={workflow.isActive ? "danger-button" : ""}>
          {workflow.isActive ? "Deactivate" : "Activate"}
        </button>
      </div>
      {error && <p className="error">{error}</p>}

      <div className="tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "builder"} className={tab === "builder" ? "active" : ""} onClick={() => setTab("builder")}>
          Builder
        </button>
        <button type="button" role="tab" aria-selected={tab === "history"} className={tab === "history" ? "active" : ""} onClick={() => setTab("history")}>
          History
        </button>
        <button type="button" role="tab" aria-selected={tab === "settings"} className={tab === "settings" ? "active" : ""} onClick={() => setTab("settings")}>
          Settings
        </button>
      </div>

      {tab === "history" ? (
        <>
          <WorkflowStats workflowId={workflow.id} />
          <WorkflowHistory workflowId={workflow.id} />
        </>
      ) : tab === "settings" ? (
        <WorkflowSettingsTab workflow={workflow} onChanged={refresh} />
      ) : (
      <div className="workflow-canvas">
        <div className="workflow-node workflow-trigger-node">
          <span className="workflow-node-icon" aria-hidden="true">
            {"⚡"}
          </span>
          <div>
            <strong>Trigger</strong>
            <p>
              {workflow.triggerEvent === "list_membership_changed" ? (
                <>
                  When a record {String(workflow.triggerConfig.direction ?? "entered")} the list &quot;
                  {lists.find((l) => l.id === workflow.triggerConfig.listId)?.name ?? String(workflow.triggerConfig.listId ?? "")}
                  &quot;
                </>
              ) : workflow.triggerEvent === "date_reached" ? (
                <>
                  {describeDateTrigger(workflow.triggerConfig)} on a {triggerType?.label ?? workflow.triggerObjectType}
                </>
              ) : (
                <>
                  When {TRIGGER_EVENT_LABELS[workflow.triggerEvent] ?? workflow.triggerEvent} on a{" "}
                  {triggerType?.label ?? workflow.triggerObjectType}
                  {workflow.triggerEvent === "property_changed" && workflow.triggerConfig.propertyName
                    ? ` (specifically "${workflow.triggerConfig.propertyName}")`
                    : ""}
                </>
              )}
            </p>
          </div>
        </div>
        <div className="workflow-connector" aria-hidden="true" />

        {workflow.actions.map((action, index) => (
          <WorkflowActionCard
            key={action.id}
            action={action}
            index={index}
            branchArms={collectBranchArms(workflow.actions)}
            isDragOver={overIndex === index}
            onDragStart={() => setDragIndex(index)}
            onDragOver={() => setOverIndex(index)}
            onDragLeave={() => setOverIndex((cur) => (cur === index ? null : cur))}
            onDrop={() => drop(index)}
            onDragEnd={() => {
              setDragIndex(null);
              setOverIndex(null);
            }}
            onEdit={() => {
              setEditor({ mode: "edit", actionId: action.id });
              setPickedType(action.actionType as ActionType);
            }}
            onRemove={() => removeAction(action.id)}
          />
        ))}

        {workflow.actions.length === 0 && !editor && <p className="nova-hint">No steps yet - add the first one below.</p>}

        <div className="workflow-connector" aria-hidden="true" />

        {editor ? (
          <ActionEditorPanel
            workflow={workflow}
            editor={editor}
            pickedType={pickedType}
            onPickType={setPickedType}
            onCancel={() => {
              setEditor(null);
              setPickedType(null);
            }}
            onSaved={async () => {
              setEditor(null);
              setPickedType(null);
              await refresh();
            }}
          />
        ) : (
          <button type="button" className="workflow-add-step-button" onClick={() => setEditor({ mode: "new" })}>
            + Add step
          </button>
        )}
      </div>
      )}
    </section>
  );
}

function timeAgo(iso: string): string {
  const seconds = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

const RUN_STATUS_META: Record<WorkflowRunStatus, { label: string; pillClass: string }> = {
  SUCCESS: { label: "Success", pillClass: "status-pill-1" },
  PARTIAL_FAILURE: { label: "Partial failure", pillClass: "status-pill-3" },
  SKIPPED: { label: "Skipped", pillClass: "status-pill-0" },
  FAILED: { label: "Failed", pillClass: "status-pill-2" },
  WAITING: { label: "Waiting", pillClass: "status-pill-4" },
  GOAL_MET: { label: "Goal met", pillClass: "status-pill-1" },
};

const STEP_STATUS_META: Record<WorkflowRunStepStatus, { label: string; pillClass: string }> = {
  RAN: { label: "Ran", pillClass: "status-pill-1" },
  SKIPPED: { label: "Skipped", pillClass: "status-pill-0" },
  FAILED: { label: "Failed", pillClass: "status-pill-2" },
};

/**
 * Goal criteria + re-enrollment (added 2026-12-09, see
 * docs/ARCHITECTURE.md -> "Workflow goal criteria + re-enrollment") - same
 * checkbox-toggle-reveals-a-condition-row UI as ActionEditorPanel's own
 * "Only run if a condition is met" (below), reused here for a single
 * top-level goal condition rather than a per-action one. The backend
 * actually stores a full FilterConfig (match + conditions[]), but the UI
 * only ever writes/reads a single-condition one - a richer AND/OR builder
 * is a reasonable future enhancement, not required for this to work.
 */
function WorkflowSettingsTab({ workflow, onChanged }: { workflow: WorkflowDto; onChanged: () => void }) {
  const [useGoal, setUseGoal] = useState(!!workflow.goalCondition);
  const [goalProperty, setGoalProperty] = useState(workflow.goalCondition?.conditions[0]?.property ?? "");
  const [goalOperator, setGoalOperator] = useState<ListOperator>(
    (workflow.goalCondition?.conditions[0]?.operator as ListOperator) ?? "equals",
  );
  const [goalValue, setGoalValue] = useState(
    workflow.goalCondition?.conditions[0]?.value !== undefined ? String(workflow.goalCondition.conditions[0].value) : "",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function saveGoal() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const goalCondition: ListFilterConfig | null = useGoal
        ? {
            match: "all",
            conditions: [
              {
                property: goalProperty,
                operator: goalOperator,
                value: goalOperator === "is_empty" || goalOperator === "is_not_empty" ? undefined : goalValue,
              },
            ],
          }
        : null;
      await api.setWorkflowGoal(workflow.id, goalCondition);
      setNotice("Saved.");
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save goal criteria");
    } finally {
      setBusy(false);
    }
  }

  async function toggleReenrollment() {
    setBusy(true);
    setError(null);
    try {
      await api.setWorkflowReenrollment(workflow.id, !workflow.allowReenrollment);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update re-enrollment");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="workflow-settings-tab">
      <h3>Goal criteria</h3>
      <p className="nova-hint">
        A record that already matches this is taken out of the workflow immediately - no further steps run, and it's logged as
        "Goal met" rather than a normal completion. Checked once when a record enrolls, and again if the workflow is waiting on a
        delay step.
      </p>
      <label className="workflow-condition-toggle">
        <input type="checkbox" checked={useGoal} onChange={(e) => setUseGoal(e.target.checked)} /> Set a goal
      </label>
      {useGoal && (
        <div className="inline-form">
          <input placeholder="property" value={goalProperty} onChange={(e) => setGoalProperty(e.target.value)} />
          <select value={goalOperator} onChange={(e) => setGoalOperator(e.target.value as ListOperator)}>
            {LIST_OPERATORS.map((op) => (
              <option key={op} value={op}>
                {op}
              </option>
            ))}
          </select>
          {goalOperator !== "is_empty" && goalOperator !== "is_not_empty" && (
            <input placeholder="value" value={goalValue} onChange={(e) => setGoalValue(e.target.value)} />
          )}
        </div>
      )}
      <div className="inline-form">
        <button type="button" onClick={saveGoal} disabled={busy || (useGoal && !goalProperty)}>
          Save goal
        </button>
      </div>

      <h3>Re-enrollment</h3>
      <p className="nova-hint">
        Off: once a record has gone through this workflow, it's never enrolled again. On: every time the trigger matches, it
        enrolls again, even if it already ran before.
      </p>
      <label className="workflow-condition-toggle">
        <input type="checkbox" checked={workflow.allowReenrollment} onChange={toggleReenrollment} disabled={busy} /> Allow
        re-enrollment
      </label>

      {notice && <p>{notice}</p>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

/**
 * Workflow execution transparency (added 2026-12-04, see
 * docs/ARCHITECTURE.md -> "Workflow execution transparency") - a run-by-run
 * trace of every time this workflow actually fired, backed by the
 * WorkflowRun/WorkflowRunStep rows workflowEngine.ts now writes alongside its
 * existing AuditLog entries. A run's own step list is fetched lazily, on
 * first expand, and cached in `details` - the list view only needs the
 * summary fields listWorkflowRuns already returns.
 */
/**
 * Workflow performance/enrollment analytics (added 2026-12-14, see
 * docs/ARCHITECTURE.md -> "Workflow performance/enrollment analytics") - a
 * one-line aggregate summary above the run-by-run history, from the same
 * WorkflowRun rows WorkflowHistory already pages through. Fetched once per
 * workflowId rather than folded into WorkflowHistory's own paginated
 * `runs` state, since the stats cover ALL runs regardless of how many
 * pages have been loaded.
 */
function WorkflowStats({ workflowId }: { workflowId: string }) {
  const [stats, setStats] = useState<WorkflowRunStatsDto | null>(null);

  useEffect(() => {
    api.getWorkflowRunStats(workflowId).then(setStats).catch(() => setStats(null));
  }, [workflowId]);

  if (!stats || stats.totalEnrolled === 0) return null;

  return (
    <p className="nova-hint">
      {stats.totalEnrolled} enrolled &middot; {stats.currentlyActive} currently active &middot; {stats.succeeded} succeeded &middot;{" "}
      {stats.failed} failed
      {stats.goalMet > 0 && <> &middot; {(stats.goalMetRate * 100).toFixed(1)}% met the goal</>}
    </p>
  );
}

function WorkflowHistory({ workflowId }: { workflowId: string }) {
  const [runs, setRuns] = useState<WorkflowRunSummaryDto[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, WorkflowRunDetailDto>>({});
  const [detailLoading, setDetailLoading] = useState<string | null>(null);

  const PAGE_SIZE = 25;

  async function loadPage(offset: number) {
    setLoading(true);
    try {
      const page = await api.listWorkflowRuns(workflowId, { limit: PAGE_SIZE, offset });
      setRuns((prev) => (offset === 0 ? page.runs : [...prev, ...page.runs]));
      setTotal(page.total);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load run history");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setRuns([]);
    setExpandedRunId(null);
    setDetails({});
    loadPage(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workflowId]);

  async function toggleExpand(runId: string) {
    if (expandedRunId === runId) {
      setExpandedRunId(null);
      return;
    }
    setExpandedRunId(runId);
    if (details[runId]) return;
    setDetailLoading(runId);
    try {
      const detail = await api.getWorkflowRun(workflowId, runId);
      setDetails((prev) => ({ ...prev, [runId]: detail }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load run details");
    } finally {
      setDetailLoading(null);
    }
  }

  if (loading && runs.length === 0) return <p>Loading...</p>;
  if (error && runs.length === 0) return <p className="error">{error}</p>;

  if (runs.length === 0) {
    return <p className="empty-state">No runs yet - this workflow hasn't fired. Once its trigger matches a record, each run will show up here.</p>;
  }

  return (
    <div className="workflow-history">
      {error && <p className="error">{error}</p>}
      <table>
        <thead>
          <tr>
            <th>Record</th>
            <th>Status</th>
            <th>Steps</th>
            <th>Started</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => {
            const meta = RUN_STATUS_META[run.status];
            const detail = details[run.id];
            const isExpanded = expandedRunId === run.id;
            return (
              <Fragment key={run.id}>
                <tr className="clickable-row" onClick={() => toggleExpand(run.id)}>
                  <td>
                    {run.recordLabel ? (
                      <Link to={`/objects/${run.objectType}/${run.recordId}`} onClick={(e) => e.stopPropagation()}>
                        {run.recordLabel}
                      </Link>
                    ) : (
                      <span className="nova-hint">Deleted record</span>
                    )}
                  </td>
                  <td>
                    <span className={`status-pill ${meta.pillClass}`}>{meta.label}</span>
                    {run.status === "WAITING" && run.resumeAt && (
                      <span className="nova-hint"> - resumes {new Date(run.resumeAt).toLocaleString()}</span>
                    )}
                  </td>
                  <td>{run.stepCount}</td>
                  <td>{timeAgo(run.startedAt)}</td>
                </tr>
                {isExpanded && (
                  <tr>
                    <td colSpan={4}>
                      {detailLoading === run.id && <p>Loading steps...</p>}
                      {detail && (
                        <ul className="workflow-run-step-list">
                          {detail.steps.map((step) => {
                            const stepMeta = STEP_STATUS_META[step.status];
                            return (
                              <li key={step.id}>
                                <span className={`status-pill ${stepMeta.pillClass}`}>{stepMeta.label}</span>
                                <span>{step.summary}</span>
                                {step.errorMessage && <span className="error">{step.errorMessage}</span>}
                              </li>
                            );
                          })}
                          {detail.steps.length === 0 && <li className="nova-hint">This workflow had no steps to run.</li>}
                        </ul>
                      )}
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {runs.length < total && (
        <button type="button" onClick={() => loadPage(runs.length)} disabled={loading}>
          {loading ? "Loading..." : "Load more"}
        </button>
      )}
    </div>
  );
}

function WorkflowActionCard({
  action,
  index,
  branchArms,
  isDragOver,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
  onEdit,
  onRemove,
}: {
  action: WorkflowActionDto;
  index: number;
  branchArms: { armId: string; stepNumber: number; arm: WorkflowBranchArmDto }[];
  isDragOver: boolean;
  onDragStart: () => void;
  onDragOver: () => void;
  onDragLeave: () => void;
  onDrop: () => void;
  onDragEnd: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const meta = ACTION_META[action.actionType as ActionType];
  const ownArms = action.actionType === "branch" ? ((action.config as { arms?: WorkflowBranchArmDto[] }).arms ?? []) : [];
  const assignedArm = action.branchArmId ? branchArms.find((b) => b.armId === action.branchArmId) : undefined;
  return (
    <>
      <div
        className={`workflow-node workflow-action-node${isDragOver ? " workflow-node-drag-over" : ""}`}
        draggable
        onDragStart={onDragStart}
        onDragOver={(e) => {
          e.preventDefault();
          onDragOver();
        }}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        onDragEnd={onDragEnd}
      >
        <span className="workflow-drag-handle" aria-hidden="true">
          {"⠱"}
        </span>
        <span className="workflow-step-number">{index + 1}</span>
        <span className="workflow-node-icon" aria-hidden="true">
          {meta?.icon ?? "⚙️"}
        </span>
        <div className="workflow-node-body">
          <strong>{meta?.label ?? action.actionType}</strong>
          <p>{describeConfig(action.actionType, action.config)}</p>
          {action.actionType === "branch" && ownArms.length > 0 && (
            <ul className="workflow-branch-arms">
              {ownArms.map((arm) => (
                <li key={arm.id}>
                  <strong>{arm.label || "(untitled)"}</strong> - {describeArmCondition(arm.condition)}
                </li>
              ))}
            </ul>
          )}
          {action.actionType !== "delay" && action.actionType !== "branch" && (
            <span className="nova-hint">
              {action.scopeConfig.target === "associated" ? `Applies to: associated "${action.scopeConfig.label}"` : "Applies to: this record"}
            </span>
          )}
          {action.condition && (
            <span className="workflow-condition-badge">
              Only if {action.condition.property} {action.condition.operator}
              {action.condition.value !== undefined && action.condition.value !== null ? ` "${String(action.condition.value)}"` : ""}
            </span>
          )}
          {assignedArm && (
            <span className="workflow-branch-path-badge">
              Path: step {assignedArm.stepNumber} &rarr; {assignedArm.arm.label || "(untitled)"}
            </span>
          )}
        </div>
        <div className="workflow-node-actions">
          <button type="button" onClick={onEdit}>
            Edit
          </button>
          <button type="button" className="danger-button" onClick={onRemove}>
            Remove
          </button>
        </div>
      </div>
      <div className="workflow-connector" aria-hidden="true" />
    </>
  );
}

function ActionEditorPanel({
  workflow,
  editor,
  pickedType,
  onPickType,
  onCancel,
  onSaved,
}: {
  workflow: WorkflowDto;
  editor: { mode: "new" | "edit"; actionId?: string };
  pickedType: ActionType | null;
  onPickType: (t: ActionType) => void;
  onCancel: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const { objectTypes } = useObjectTypes();
  const existing = editor.mode === "edit" ? workflow.actions.find((a) => a.id === editor.actionId) : undefined;

  const [scopeTarget, setScopeTarget] = useState<"self" | "associated">(existing?.scopeConfig.target ?? "self");
  const [scopeLabel, setScopeLabel] = useState(existing?.scopeConfig.label ?? "");
  const [error, setError] = useState<string | null>(null);

  const existingConfig = (existing?.config ?? {}) as Record<string, unknown>;
  const [propName, setPropName] = useState(String(existingConfig.propertyName ?? ""));
  const [propValue, setPropValue] = useState(String(existingConfig.value ?? ""));
  const [createObjType, setCreateObjType] = useState(String(existingConfig.objectTypeName ?? ""));
  const [createProps, setCreateProps] = useState<{ key: string; value: string }[]>(
    existingConfig.properties
      ? Object.entries(existingConfig.properties as Record<string, string>).map(([key, value]) => ({ key, value }))
      : [{ key: "", value: "" }],
  );
  const [assocObjType, setAssocObjType] = useState(String(existingConfig.toObjectType ?? ""));
  const [assocRecordOptions, setAssocRecordOptions] = useState<CrmRecordDto[]>([]);
  const [assocToRecordId, setAssocToRecordId] = useState(String(existingConfig.toRecordId ?? ""));
  const [assocLabel, setAssocLabel] = useState(String(existingConfig.label ?? ""));
  const [emailSubject, setEmailSubject] = useState(String(existingConfig.subject ?? ""));
  const [emailBody, setEmailBody] = useState(String(existingConfig.body ?? ""));
  const [webhookUrl, setWebhookUrl] = useState(String(existingConfig.url ?? ""));
  const [code, setCode] = useState(String(existingConfig.code ?? ""));
  const [slackTemplate, setSlackTemplate] = useState(String(existingConfig.template ?? ""));
  const [delayHours, setDelayHours] = useState(String(existingConfig.durationHours ?? ""));
  const [sequences, setSequences] = useState<EmailSequenceDto[]>([]);
  const [enrollSequenceId, setEnrollSequenceId] = useState(String(existingConfig.sequenceId ?? ""));

  const [teams, setTeams] = useState<TeamDto[]>([]);
  const [users, setUsers] = useState<UserDto[]>([]);
  const [rotatePoolType, setRotatePoolType] = useState<"team" | "people">(existingConfig.teamId ? "team" : "people");
  const [rotateTeamId, setRotateTeamId] = useState(String(existingConfig.teamId ?? ""));
  const [rotateUserIds, setRotateUserIds] = useState<string[]>((existingConfig.userIds as string[] | undefined) ?? []);
  const [rotateStrategy, setRotateStrategy] = useState<"round_robin" | "random" | "load_balanced">(
    (existingConfig.strategy as "round_robin" | "random" | "load_balanced" | undefined) ?? "round_robin",
  );
  const [rotateFallbackUserId, setRotateFallbackUserId] = useState(String(existingConfig.fallbackUserId ?? ""));

  // Territory-based record routing (added 2026-12-14, see
  // docs/ARCHITECTURE.md -> "Territory-based record routing") - an
  // alternate mode of the same "rotate_owner" action: instead of one fixed
  // pool for every record, each rule below picks the pool for a record by
  // matching its own properties, first rule to match wins (same shape as
  // a "branch" step's own paths below, just picking a pool instead of a
  // path). Distribute strategy and fallback owner stay shared across every
  // rule - only the candidate pool varies per rule.
  const existingTerritoryRules =
    (existingConfig.rules as
      | { id: string; label: string; condition: ListFilterCondition | null; teamId?: string; userIds?: string[] }[]
      | undefined) ?? [];
  const [rotationMode, setRotationMode] = useState<"single" | "territory">(existingTerritoryRules.length > 0 ? "territory" : "single");
  const [territoryRules, setTerritoryRules] = useState<
    {
      id: string;
      label: string;
      isDefault: boolean;
      condProperty: string;
      condOperator: ListOperator;
      condValue: string;
      poolType: "team" | "people";
      teamId: string;
      userIds: string[];
    }[]
  >(
    existingTerritoryRules.length > 0
      ? existingTerritoryRules.map((r) => ({
          id: r.id,
          label: r.label,
          isDefault: r.condition === null,
          condProperty: r.condition?.property ?? "",
          condOperator: (r.condition?.operator as ListOperator) ?? "equals",
          condValue: r.condition?.value !== undefined ? String(r.condition.value) : "",
          poolType: r.teamId ? "team" : "people",
          teamId: r.teamId ?? "",
          userIds: r.userIds ?? [],
        }))
      : [
          {
            id: crypto.randomUUID(),
            label: "",
            isDefault: false,
            condProperty: "",
            condOperator: "equals",
            condValue: "",
            poolType: "people",
            teamId: "",
            userIds: [],
          },
        ],
  );

  function updateTerritoryRule(index: number, patch: Partial<(typeof territoryRules)[number]>) {
    setTerritoryRules((rows) => rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }

  function toggleTerritoryRuleUser(index: number, userId: string) {
    setTerritoryRules((rows) =>
      rows.map((r, i) =>
        i === index ? { ...r, userIds: r.userIds.includes(userId) ? r.userIds.filter((id) => id !== userId) : [...r.userIds, userId] } : r,
      ),
    );
  }

  const [marketingEvents, setMarketingEvents] = useState<CrmRecordDto[]>([]);
  const [registerEventId, setRegisterEventId] = useState(String(existingConfig.eventId ?? ""));

  const existingArms = (existingConfig.arms as WorkflowBranchArmDto[] | undefined) ?? [];
  const [arms, setArms] = useState<
    { id: string; label: string; isDefault: boolean; condProperty: string; condOperator: ListOperator; condValue: string }[]
  >(
    existingArms.length > 0
      ? existingArms.map((a) => ({
          id: a.id,
          label: a.label,
          isDefault: a.condition === null,
          condProperty: a.condition?.property ?? "",
          condOperator: (a.condition?.operator as ListOperator) ?? "equals",
          condValue: a.condition?.value !== undefined ? String(a.condition.value) : "",
        }))
      : [{ id: crypto.randomUUID(), label: "", isDefault: false, condProperty: "", condOperator: "equals", condValue: "" }],
  );

  function updateArm(index: number, patch: Partial<(typeof arms)[number]>) {
    setArms((rows) => rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }

  const [useCondition, setUseCondition] = useState(!!existing?.condition);
  const [condProperty, setCondProperty] = useState(existing?.condition?.property ?? "");
  const [condOperator, setCondOperator] = useState<ListOperator>((existing?.condition?.operator as ListOperator) ?? "equals");
  const [condValue, setCondValue] = useState(existing?.condition?.value !== undefined ? String(existing.condition.value) : "");

  // Multi-path branching (added 2026-12-10) - every path declared by every
  // OTHER "branch" step in this workflow (a branch can't be its own child).
  const branchArmOptions = collectBranchArms(workflow.actions.filter((a) => a.id !== editor.actionId));
  const [branchArmId, setBranchArmId] = useState(existing?.branchArmId ?? "");

  useEffect(() => {
    if (assocObjType) api.listRecords(assocObjType).then(setAssocRecordOptions).catch(() => setAssocRecordOptions([]));
    api.listSequences().then(setSequences).catch(() => setSequences([]));
    api.listTeams().then(setTeams).catch(() => setTeams([]));
    api.listUsers().then(setUsers).catch(() => setUsers([]));
    api.listRecords("marketing_event").then(setMarketingEvents).catch(() => setMarketingEvents([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function toggleRotateUser(userId: string) {
    setRotateUserIds((ids) => (ids.includes(userId) ? ids.filter((id) => id !== userId) : [...ids, userId]));
  }

  async function onPickAssocObjType(name: string) {
    setAssocObjType(name);
    setAssocToRecordId("");
    setAssocRecordOptions(name ? await api.listRecords(name) : []);
  }

  function updatePropRow(index: number, field: "key" | "value", value: string) {
    setCreateProps((rows) => rows.map((r, i) => (i === index ? { ...r, [field]: value } : r)));
  }

  function buildConfig(type: ActionType): unknown {
    switch (type) {
      case "update_property":
        return { propertyName: propName, value: propValue };
      case "create_record": {
        const properties: Record<string, string> = {};
        for (const row of createProps) if (row.key) properties[row.key] = row.value;
        return { objectTypeName: createObjType, properties };
      }
      case "create_association":
        return { toRecordId: assocToRecordId, toObjectType: assocObjType, label: assocLabel };
      case "send_email":
        return { subject: emailSubject, body: emailBody };
      case "call_webhook":
        return { url: webhookUrl };
      case "run_code":
        return { code };
      case "send_slack_message":
        return { template: slackTemplate };
      case "delay":
        return { durationHours: Number(delayHours) };
      case "branch":
        return {
          arms: arms.map((a) => ({
            id: a.id,
            label: a.label,
            condition: a.isDefault
              ? null
              : {
                  property: a.condProperty,
                  operator: a.condOperator,
                  value: a.condOperator === "is_empty" || a.condOperator === "is_not_empty" ? undefined : a.condValue,
                },
          })),
        };
      case "enroll_in_sequence":
        return { sequenceId: enrollSequenceId, sequenceName: sequences.find((s) => s.id === enrollSequenceId)?.name };
      case "rotate_owner":
        if (rotationMode === "territory") {
          return {
            strategy: rotateStrategy,
            fallbackUserId: rotateFallbackUserId || undefined,
            rules: territoryRules.map((r) => ({
              id: r.id,
              label: r.label,
              condition: r.isDefault
                ? null
                : {
                    property: r.condProperty,
                    operator: r.condOperator,
                    value: r.condOperator === "is_empty" || r.condOperator === "is_not_empty" ? undefined : r.condValue,
                  },
              teamId: r.poolType === "team" ? r.teamId : undefined,
              teamName: r.poolType === "team" ? teams.find((t) => t.id === r.teamId)?.name : undefined,
              userIds: r.poolType === "people" ? r.userIds : undefined,
              userNames: r.poolType === "people" ? r.userIds.map((id) => users.find((u) => u.id === id)?.name ?? id) : undefined,
            })),
          };
        }
        return rotatePoolType === "team"
          ? { teamId: rotateTeamId, teamName: teams.find((t) => t.id === rotateTeamId)?.name, strategy: rotateStrategy, fallbackUserId: rotateFallbackUserId || undefined }
          : {
              userIds: rotateUserIds,
              userNames: rotateUserIds.map((id) => users.find((u) => u.id === id)?.name ?? id),
              strategy: rotateStrategy,
              fallbackUserId: rotateFallbackUserId || undefined,
            };
      case "register_for_marketing_event":
        return { eventId: registerEventId, eventName: marketingEvents.find((e) => e.id === registerEventId)?.primaryLabel };
    }
  }

  function isValid(type: ActionType): boolean {
    if (scopeTarget === "associated" && !scopeLabel.trim()) return false;
    switch (type) {
      case "update_property":
        return !!propName.trim();
      case "create_record":
        return !!createObjType;
      case "create_association":
        return !!assocObjType && !!assocToRecordId && !!assocLabel.trim();
      case "send_email":
        return !!emailSubject.trim() && !!emailBody.trim();
      case "call_webhook":
        return !!webhookUrl.trim();
      case "run_code":
        return !!code.trim();
      case "send_slack_message":
        return !!slackTemplate.trim();
      case "delay":
        return Number(delayHours) > 0;
      case "branch":
        return arms.length > 0 && arms.every((a) => a.label.trim() && (a.isDefault || a.condProperty.trim()));
      case "enroll_in_sequence":
        return !!enrollSequenceId;
      case "rotate_owner":
        if (rotationMode === "territory") {
          return (
            !!rotateFallbackUserId &&
            territoryRules.length > 0 &&
            territoryRules.every(
              (r) => r.label.trim() && (r.isDefault || r.condProperty.trim()) && (r.poolType === "team" ? !!r.teamId : r.userIds.length > 0),
            )
          );
        }
        return (rotatePoolType === "team" ? !!rotateTeamId : rotateUserIds.length > 0) && !!rotateFallbackUserId;
      case "register_for_marketing_event":
        return !!registerEventId;
    }
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!pickedType) return;
    setError(null);

    const scopeConfig: ScopeConfigDto = scopeTarget === "associated" ? { target: "associated", label: scopeLabel.trim() } : { target: "self" };
    const condition: ListFilterCondition | undefined =
      useCondition && condProperty
        ? { property: condProperty, operator: condOperator, value: condOperator === "is_empty" || condOperator === "is_not_empty" ? undefined : condValue }
        : undefined;

    try {
      if (editor.mode === "edit" && editor.actionId) {
        await api.updateWorkflowAction(workflow.id, editor.actionId, {
          actionType: pickedType,
          config: buildConfig(pickedType),
          scopeConfig,
          condition,
          branchArmId: branchArmId || undefined,
        });
      } else {
        await api.addWorkflowAction(workflow.id, {
          actionType: pickedType,
          config: buildConfig(pickedType),
          scopeConfig,
          condition,
          branchArmId: branchArmId || undefined,
        });
      }
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save step");
    }
  }

  // Stage 1: pick a type (only for a brand-new action - editing an
  // existing one already knows its type).
  if (!pickedType) {
    return (
      <div className="workflow-node workflow-editor-panel">
        <strong>Choose an action</strong>
        <div className="workflow-action-picker">
          {ACTION_TYPES.map((t) => (
            <button type="button" key={t} className="workflow-action-tile" onClick={() => onPickType(t)}>
              <span className="workflow-node-icon" aria-hidden="true">
                {ACTION_META[t].icon}
              </span>
              <strong>{ACTION_META[t].label}</strong>
              <span>{ACTION_META[t].description}</span>
            </button>
          ))}
        </div>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    );
  }

  // Stage 2: configure the chosen type.
  return (
    <form className="workflow-node workflow-editor-panel" onSubmit={save}>
      <div className="workflow-editor-panel-header">
        <span className="workflow-node-icon" aria-hidden="true">
          {ACTION_META[pickedType].icon}
        </span>
        <strong>{ACTION_META[pickedType].label}</strong>
      </div>

      {pickedType === "update_property" && (
        <>
          <input placeholder="Property name (e.g. lifecycle_stage)" value={propName} onChange={(e) => setPropName(e.target.value)} />
          <input placeholder="New value" value={propValue} onChange={(e) => setPropValue(e.target.value)} />
        </>
      )}

      {pickedType === "create_record" && (
        <>
          <select value={createObjType} onChange={(e) => setCreateObjType(e.target.value)}>
            <option value="">Object type...</option>
            {objectTypes.map((t) => (
              <option key={t.id} value={t.name}>
                {t.label}
              </option>
            ))}
          </select>
          {createProps.map((row, i) => (
            <span key={i} className="kv-row">
              <input placeholder="property" value={row.key} onChange={(e) => updatePropRow(i, "key", e.target.value)} />
              <input placeholder="value" value={row.value} onChange={(e) => updatePropRow(i, "value", e.target.value)} />
            </span>
          ))}
          <button type="button" onClick={() => setCreateProps((rows) => [...rows, { key: "", value: "" }])}>
            + property
          </button>
        </>
      )}

      {pickedType === "create_association" && (
        <>
          <select value={assocObjType} onChange={(e) => onPickAssocObjType(e.target.value)}>
            <option value="">Associate with object type...</option>
            {objectTypes.map((t) => (
              <option key={t.id} value={t.name}>
                {t.label}
              </option>
            ))}
          </select>
          <select value={assocToRecordId} onChange={(e) => setAssocToRecordId(e.target.value)} disabled={!assocObjType}>
            <option value="">Select record...</option>
            {assocRecordOptions.map((r) => (
              <option key={r.id} value={r.id}>
                {r.primaryLabel ?? r.id}
              </option>
            ))}
          </select>
          <input placeholder="label (e.g. employer)" value={assocLabel} onChange={(e) => setAssocLabel(e.target.value)} />
        </>
      )}

      {pickedType === "send_email" && (
        <>
          <input placeholder="Subject ({{property}} ok)" value={emailSubject} onChange={(e) => setEmailSubject(e.target.value)} />
          <input placeholder="Body ({{property}} ok)" value={emailBody} onChange={(e) => setEmailBody(e.target.value)} />
        </>
      )}

      {pickedType === "call_webhook" && (
        <input placeholder="https://your-endpoint.example.com/hook" value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} />
      )}

      {pickedType === "run_code" && (
        <div>
          <p className="nova-hint">
            Runs in a locked-down sandbox: no network, no filesystem, no access to the rest of this app - just a <code>properties</code> object
            with the record's current values. End with a plain object to set properties, e.g.{" "}
            <code>{"({ full_name: properties.first_name + ' ' + properties.last_name })"}</code>
          </p>
          <textarea
            placeholder="({ full_name: properties.first_name + ' ' + properties.last_name })"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            rows={4}
            className="embed-snippet"
          />
        </div>
      )}

      {pickedType === "send_slack_message" && (
        <div>
          <p className="nova-hint">
            Posts to your connected Slack channel (connect it from the <Link to="/marketplace">Marketplace</Link> first).
          </p>
          <textarea
            placeholder="New deal: {{name}} just moved to {{stage_id}}"
            value={slackTemplate}
            onChange={(e) => setSlackTemplate(e.target.value)}
            rows={3}
            className="embed-snippet"
          />
        </div>
      )}

      {pickedType === "enroll_in_sequence" && (
        <div>
          <p className="nova-hint">
            Enrolls this record in an existing, active email sequence (manage sequences from the Email area first).
          </p>
          <select value={enrollSequenceId} onChange={(e) => setEnrollSequenceId(e.target.value)}>
            <option value="">Select a sequence...</option>
            {sequences
              .filter((s) => s.isActive)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
          </select>
          {sequences.length > 0 && sequences.every((s) => !s.isActive) && (
            <p className="nova-hint">None of your sequences are active yet - activate one before using this action.</p>
          )}
        </div>
      )}

      {pickedType === "rotate_owner" && (
        <div>
          <p className="nova-hint">Sets this record's "Owner" property - distributed across a team or a hand-picked list of people.</p>
          <label className="workflow-condition-toggle">
            <input type="radio" checked={rotationMode === "single"} onChange={() => setRotationMode("single")} /> One pool for every record
          </label>
          <label className="workflow-condition-toggle">
            <input type="radio" checked={rotationMode === "territory"} onChange={() => setRotationMode("territory")} /> Route by territory
          </label>

          {rotationMode === "single" && (
            <>
              <label className="workflow-condition-toggle">
                <input type="radio" checked={rotatePoolType === "team"} onChange={() => setRotatePoolType("team")} /> A team
              </label>
              {rotatePoolType === "team" && (
                <select value={rotateTeamId} onChange={(e) => setRotateTeamId(e.target.value)}>
                  <option value="">Select a team...</option>
                  {teams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.members.length} {t.members.length === 1 ? "member" : "members"})
                    </option>
                  ))}
                </select>
              )}
              <label className="workflow-condition-toggle">
                <input type="radio" checked={rotatePoolType === "people"} onChange={() => setRotatePoolType("people")} /> Specific people
              </label>
              {rotatePoolType === "people" && (
                <div className="workflow-branch-arm-row">
                  {users.map((u) => (
                    <label key={u.id} className="workflow-condition-toggle">
                      <input type="checkbox" checked={rotateUserIds.includes(u.id)} onChange={() => toggleRotateUser(u.id)} /> {u.name}
                    </label>
                  ))}
                </div>
              )}
            </>
          )}

          {rotationMode === "territory" && (
            <div>
              <p className="nova-hint">
                Each territory below has its own condition, checked in order - the first one that matches this record picks its pool.
                Mark one territory "always (catch-all)" to cover anything the others miss; otherwise a record matching none of them
                gets the fallback owner below.
              </p>
              {territoryRules.map((rule, i) => (
                <div key={rule.id} className="workflow-branch-arm-row">
                  <input
                    placeholder={`Territory ${i + 1} name`}
                    value={rule.label}
                    onChange={(e) => updateTerritoryRule(i, { label: e.target.value })}
                  />
                  <label className="workflow-condition-toggle">
                    <input type="checkbox" checked={rule.isDefault} onChange={(e) => updateTerritoryRule(i, { isDefault: e.target.checked })} />{" "}
                    Always (catch-all)
                  </label>
                  {!rule.isDefault && (
                    <div className="inline-form">
                      <input
                        placeholder="property"
                        value={rule.condProperty}
                        onChange={(e) => updateTerritoryRule(i, { condProperty: e.target.value })}
                      />
                      <select
                        value={rule.condOperator}
                        onChange={(e) => updateTerritoryRule(i, { condOperator: e.target.value as ListOperator })}
                      >
                        {LIST_OPERATORS.map((op) => (
                          <option key={op} value={op}>
                            {op}
                          </option>
                        ))}
                      </select>
                      {rule.condOperator !== "is_empty" && rule.condOperator !== "is_not_empty" && (
                        <input placeholder="value" value={rule.condValue} onChange={(e) => updateTerritoryRule(i, { condValue: e.target.value })} />
                      )}
                    </div>
                  )}
                  <label className="workflow-condition-toggle">
                    <input type="radio" checked={rule.poolType === "team"} onChange={() => updateTerritoryRule(i, { poolType: "team" })} /> A team
                  </label>
                  {rule.poolType === "team" && (
                    <select value={rule.teamId} onChange={(e) => updateTerritoryRule(i, { teamId: e.target.value })}>
                      <option value="">Select a team...</option>
                      {teams.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({t.members.length} {t.members.length === 1 ? "member" : "members"})
                        </option>
                      ))}
                    </select>
                  )}
                  <label className="workflow-condition-toggle">
                    <input type="radio" checked={rule.poolType === "people"} onChange={() => updateTerritoryRule(i, { poolType: "people" })} />{" "}
                    Specific people
                  </label>
                  {rule.poolType === "people" && (
                    <div className="workflow-branch-arm-row">
                      {users.map((u) => (
                        <label key={u.id} className="workflow-condition-toggle">
                          <input type="checkbox" checked={rule.userIds.includes(u.id)} onChange={() => toggleTerritoryRuleUser(i, u.id)} /> {u.name}
                        </label>
                      ))}
                    </div>
                  )}
                  {territoryRules.length > 1 && (
                    <button type="button" className="danger-button" onClick={() => setTerritoryRules((rows) => rows.filter((_, idx) => idx !== i))}>
                      Remove territory
                    </button>
                  )}
                </div>
              ))}
              <button
                type="button"
                onClick={() =>
                  setTerritoryRules((rows) => [
                    ...rows,
                    {
                      id: crypto.randomUUID(),
                      label: "",
                      isDefault: false,
                      condProperty: "",
                      condOperator: "equals",
                      condValue: "",
                      poolType: "people",
                      teamId: "",
                      userIds: [],
                    },
                  ])
                }
              >
                + Add territory
              </button>
            </div>
          )}

          <label className="workflow-scope-label">
            Distribute
            <select value={rotateStrategy} onChange={(e) => setRotateStrategy(e.target.value as typeof rotateStrategy)}>
              <option value="round_robin">Round robin</option>
              <option value="random">Randomly</option>
              <option value="load_balanced">To whoever has the fewest</option>
            </select>
          </label>
          <label className="workflow-scope-label">
            Fallback owner (used if the pool above is empty{rotationMode === "territory" ? ", or no territory matches" : ""})
            <select value={rotateFallbackUserId} onChange={(e) => setRotateFallbackUserId(e.target.value)}>
              <option value="">Select a person...</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {pickedType === "register_for_marketing_event" && (
        <div>
          <p className="nova-hint">
            Registers this contact for one of your marketing events (manage events from the Marketing area first).
          </p>
          <select value={registerEventId} onChange={(e) => setRegisterEventId(e.target.value)}>
            <option value="">Select an event...</option>
            {marketingEvents.map((ev) => (
              <option key={ev.id} value={ev.id}>
                {ev.primaryLabel ?? ev.id}
              </option>
            ))}
          </select>
        </div>
      )}

      {pickedType === "delay" && (
        <div>
          <p className="nova-hint">
            Pauses this run here - every step after this one waits until the delay has passed, even across a server restart.
          </p>
          <label className="workflow-scope-label">
            Wait
            <input
              type="number"
              min={1}
              step="any"
              placeholder="hours"
              value={delayHours}
              onChange={(e) => setDelayHours(e.target.value)}
            />
            hours
          </label>
        </div>
      )}

      {pickedType === "branch" && (
        <div>
          <p className="nova-hint">
            Each path below has its own condition, checked in order - the first one that matches wins, and only it runs. Mark one path
            "always (default)" to act as an else/catch-all; otherwise a record that matches no path just falls through to whatever
            comes after this step.
          </p>
          {arms.map((arm, i) => (
            <div key={arm.id} className="workflow-branch-arm-row">
              <input
                placeholder={`Path ${i + 1} name`}
                value={arm.label}
                onChange={(e) => updateArm(i, { label: e.target.value })}
              />
              <label className="workflow-condition-toggle">
                <input type="checkbox" checked={arm.isDefault} onChange={(e) => updateArm(i, { isDefault: e.target.checked })} /> Always (default
                path)
              </label>
              {!arm.isDefault && (
                <div className="inline-form">
                  <input placeholder="property" value={arm.condProperty} onChange={(e) => updateArm(i, { condProperty: e.target.value })} />
                  <select value={arm.condOperator} onChange={(e) => updateArm(i, { condOperator: e.target.value as ListOperator })}>
                    {LIST_OPERATORS.map((op) => (
                      <option key={op} value={op}>
                        {op}
                      </option>
                    ))}
                  </select>
                  {arm.condOperator !== "is_empty" && arm.condOperator !== "is_not_empty" && (
                    <input placeholder="value" value={arm.condValue} onChange={(e) => updateArm(i, { condValue: e.target.value })} />
                  )}
                </div>
              )}
              {arms.length > 1 && (
                <button type="button" className="danger-button" onClick={() => setArms((rows) => rows.filter((_, idx) => idx !== i))}>
                  Remove path
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            onClick={() =>
              setArms((rows) => [
                ...rows,
                { id: crypto.randomUUID(), label: "", isDefault: false, condProperty: "", condOperator: "equals", condValue: "" },
              ])
            }
          >
            + Add path
          </button>
        </div>
      )}

      {pickedType !== "delay" && pickedType !== "branch" && (
        <>
          <label className="workflow-scope-label">
            Applies to
            <select value={scopeTarget} onChange={(e) => setScopeTarget(e.target.value as "self" | "associated")}>
              <option value="self">This record</option>
              <option value="associated">An associated record</option>
            </select>
          </label>
          {scopeTarget === "associated" && (
            <input placeholder="Association label (e.g. employer)" value={scopeLabel} onChange={(e) => setScopeLabel(e.target.value)} />
          )}
        </>
      )}

      {branchArmOptions.length > 0 && (
        <label className="workflow-scope-label">
          Branch path
          <select value={branchArmId} onChange={(e) => setBranchArmId(e.target.value)}>
            <option value="">(not part of a branch)</option>
            {branchArmOptions.map((b) => (
              <option key={b.armId} value={b.armId}>
                Step {b.stepNumber} &rarr; {b.arm.label || "(untitled)"}
              </option>
            ))}
          </select>
        </label>
      )}

      <label className="workflow-condition-toggle">
        <input type="checkbox" checked={useCondition} onChange={(e) => setUseCondition(e.target.checked)} /> Only run if a condition is met
      </label>
      {useCondition && (
        <div className="inline-form">
          <input placeholder="property" value={condProperty} onChange={(e) => setCondProperty(e.target.value)} />
          <select value={condOperator} onChange={(e) => setCondOperator(e.target.value as ListOperator)}>
            {LIST_OPERATORS.map((op) => (
              <option key={op} value={op}>
                {op}
              </option>
            ))}
          </select>
          {condOperator !== "is_empty" && condOperator !== "is_not_empty" && (
            <input placeholder="value" value={condValue} onChange={(e) => setCondValue(e.target.value)} />
          )}
        </div>
      )}

      {error && <p className="error">{error}</p>}
      <div className="inline-form">
        <button type="submit" disabled={!isValid(pickedType)}>
          {editor.mode === "edit" ? "Save changes" : "Add step"}
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
