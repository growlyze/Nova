import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, type WorkflowDto } from "./api.js";
import { useObjectTypes } from "./objectTypesContext.js";

const TRIGGER_EVENTS = ["record_created", "property_changed", "association_created"] as const;
type TriggerEvent = (typeof TRIGGER_EVENTS)[number];

const TRIGGER_EVENT_LABELS: Record<TriggerEvent, string> = {
  record_created: "Record is created",
  property_changed: "Property changes",
  association_created: "Association is created",
};

/**
 * The workflow LIST - creating one just opens its dedicated builder
 * (WorkflowBuilder.tsx) immediately, same as HubSpot/GHL's own "name it,
 * then build it" flow. The actual step-by-step editing used to happen
 * inline, expanded under this same table row - moved to its own full page
 * (added 2026-12-02, see docs/ARCHITECTURE.md -> "Visual workflow builder")
 * because a real connected-steps canvas needs more room than a table row
 * can give it.
 */
export function Workflows() {
  const { objectTypes } = useObjectTypes();
  const navigate = useNavigate();
  const [workflows, setWorkflows] = useState<WorkflowDto[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [triggerObjectType, setTriggerObjectType] = useState("");
  const [triggerEvent, setTriggerEvent] = useState<TriggerEvent>("record_created");
  const [propertyFilter, setPropertyFilter] = useState("");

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

  async function createWorkflow(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const triggerConfig = triggerEvent === "property_changed" && propertyFilter ? { propertyName: propertyFilter } : undefined;
      const created = await api.createWorkflow({ name, triggerObjectType, triggerEvent, triggerConfig });
      navigate(`/automation/workflows/${created.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create workflow");
    }
  }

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

      <h3>New workflow</h3>
      <form className="inline-form" onSubmit={createWorkflow}>
        <input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} required />
        <select value={triggerObjectType} onChange={(e) => setTriggerObjectType(e.target.value)} required>
          <option value="">Trigger object...</option>
          {objectTypes.map((t) => (
            <option key={t.id} value={t.name}>
              {t.label}
            </option>
          ))}
        </select>
        <select value={triggerEvent} onChange={(e) => setTriggerEvent(e.target.value as TriggerEvent)}>
          {TRIGGER_EVENTS.map((ev) => (
            <option key={ev} value={ev}>
              {TRIGGER_EVENT_LABELS[ev]}
            </option>
          ))}
        </select>
        {triggerEvent === "property_changed" && (
          <input
            placeholder="property name (optional filter)"
            value={propertyFilter}
            onChange={(e) => setPropertyFilter(e.target.value)}
          />
        )}
        <button type="submit">Create workflow</button>
      </form>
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
                {TRIGGER_EVENT_LABELS[w.triggerEvent as TriggerEvent] ?? w.triggerEvent} on {w.triggerObjectType}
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
