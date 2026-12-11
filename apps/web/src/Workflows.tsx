import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, type WorkflowDto } from "./api.js";

const TRIGGER_EVENT_LABELS: Record<string, string> = {
  record_created: "Record is created",
  property_changed: "Property changes",
  association_created: "Association is created",
  list_membership_changed: "List membership changes",
  email_opened: "Email is opened",
  email_clicked: "Email link is clicked",
  call_logged: "Call is logged",
  sms_received: "SMS is received",
};

/**
 * The workflow LIST - creating one navigates to its own dedicated page
 * (NewWorkflow.tsx, at /automation/workflows/new, added 2026-12-10,
 * production feedback) instead of expanding a 3-step wizard inline above
 * this table, which crowded the list and capped at this page's own width.
 * Editing an existing workflow's steps already had its own full page
 * (WorkflowBuilder.tsx, see docs/ARCHITECTURE.md -> "Visual workflow
 * builder") - creation now matches that same "its own page, not an
 * accordion" shape.
 */
export function Workflows() {
  const navigate = useNavigate();
  const [workflows, setWorkflows] = useState<WorkflowDto[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      setWorkflows(await api.listWorkflows());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load workflows");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function toggleActive(e: React.MouseEvent, workflow: WorkflowDto) {
    e.stopPropagation();
    e.preventDefault();
    await api.setWorkflowActive(workflow.id, !workflow.isActive);
    refresh();
  }

  async function remove(e: React.MouseEvent, workflowId: string) {
    e.stopPropagation();
    e.preventDefault();
    if (!window.confirm("Delete this workflow? This can't be undone.")) return;
    await api.deleteWorkflow(workflowId);
    refresh();
  }

  return (
    <section>
      <h2>Workflows</h2>

      <button type="button" className="workflow-add-step-button" onClick={() => navigate("/automation/workflows/new")}>
        + Create workflow
      </button>

      {error && <p className="error">{error}</p>}

      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Trigger</th>
            <th>Actions</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {workflows.map((w) => (
            <tr key={w.id} className="clickable-row" onClick={() => navigate(`/automation/workflows/${w.id}`)}>
              <td>
                <Link to={`/automation/workflows/${w.id}`} onClick={(e) => e.stopPropagation()}>
                  {w.name}
                </Link>
              </td>
              <td>
                {TRIGGER_EVENT_LABELS[w.triggerEvent] ?? w.triggerEvent} on {w.triggerObjectType}
              </td>
              <td>{w.actions.length}</td>
              <td>
                <span className={`status-pill status-pill-${w.isActive ? 1 : 3}`}>{w.isActive ? "Active" : "Inactive"}</span>
              </td>
              <td>
                <button type="button" onClick={(e) => toggleActive(e, w)}>
                  {w.isActive ? "Deactivate" : "Activate"}
                </button>
                <button type="button" className="danger-button" onClick={(e) => remove(e, w.id)}>
                  Delete
                </button>
              </td>
            </tr>
          ))}
          {workflows.length === 0 && (
            <tr>
              <td colSpan={5}>
                <div className="empty-state">
                  <span className="empty-state-icon" aria-hidden="true">
                    {"⚙️"}
                  </span>
                  No workflows yet - create one above to get started.
                </div>
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}
