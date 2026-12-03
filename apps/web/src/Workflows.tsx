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

const TRIGGER_EVENT_META: Record<TriggerEvent, { icon: string; description: string }> = {
  record_created: { icon: "\u{2795}", description: "Fires once, right when a new record of this type is created." },
  property_changed: {
    icon: "\u{270F}\u{FE0F}",
    description: "Fires whenever a property on this record type is updated - optionally only one specific property.",
  },
  association_created: { icon: "\u{1F517}", description: "Fires when this record type gets linked to another record." },
};

/**
 * The workflow LIST - creating one just opens its dedicated builder
 * (WorkflowBuilder.tsx) immediately, same as HubSpot/GHL's own "name it,
 * then build it" flow. The actual step-by-step editing used to happen
 * inline, expanded under this same table row - moved to its own full page
 * (added 2026-12-02, see docs/ARCHITECTURE.md -> "Visual workflow builder")
 * because a real connected-steps canvas needs more room than a table row
 * can give it.
 *
 * Creating a NEW workflow (added 2026-12-04, see docs/ARCHITECTURE.md ->
 * "Workflow creation wizard") is its own 3-step wizard - name, then
 * trigger, then a review/create step - instead of one cramped form with
 * every field at once. It mirrors WorkflowBuilder.tsx's own
 * "icon-tile-grid, then a focused follow-up" pattern for picking the
 * trigger event, so creating a workflow and adding its steps feel like
 * the same system. The wizard only stages name/trigger choices in local
 * state and still makes exactly one api.createWorkflow() call at the end
 * - same request shape as before, just gated behind steps instead of one
 * form.
 */
export function Workflows() {
  const { objectTypes } = useObjectTypes();
  const navigate = useNavigate();
  const [workflows, setWorkflows] = useState<WorkflowDto[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3>(1);
  const [wizardName, setWizardName] = useState("");
  const [wizardTriggerEvent, setWizardTriggerEvent] = useState<TriggerEvent | null>(null);
  const [wizardObjectType, setWizardObjectType] = useState("");
  const [wizardPropertyName, setWizardPropertyName] = useState("");
  const [creating, setCreating] = useState(false);

  const wizardObjectTypeDef = objectTypes.find((t) => t.name === wizardObjectType);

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

  function openWizard() {
    setWizardName("");
    setWizardTriggerEvent(null);
    setWizardObjectType("");
    setWizardPropertyName("");
    setWizardStep(1);
    setError(null);
    setWizardOpen(true);
  }

  function closeWizard() {
    setWizardOpen(false);
  }

  async function createWorkflow(e: FormEvent) {
    e.preventDefault();
    if (!wizardTriggerEvent) return;
    setError(null);
    setCreating(true);
    try {
      const triggerConfig =
        wizardTriggerEvent === "property_changed" && wizardPropertyName ? { propertyName: wizardPropertyName } : undefined;
      const created = await api.createWorkflow({
        name: wizardName.trim(),
        triggerObjectType: wizardObjectType,
        triggerEvent: wizardTriggerEvent,
        triggerConfig,
      });
      setWizardOpen(false);
      navigate(`/automation/workflows/${created.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create workflow");
    } finally {
      setCreating(false);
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

      {!wizardOpen && (
        <button type="button" className="workflow-add-step-button" onClick={openWizard}>
          + Create workflow
        </button>
      )}

      {wizardOpen && wizardStep === 1 && (
        <div className="workflow-node workflow-editor-panel">
          <span className="workflow-wizard-step">Step 1 of 3: Name</span>
          <strong>Name this workflow</strong>
          <input
            autoFocus
            placeholder="e.g. Welcome new leads"
            value={wizardName}
            onChange={(e) => setWizardName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && wizardName.trim() && setWizardStep(2)}
          />
          <div className="inline-form">
            <button type="button" disabled={!wizardName.trim()} onClick={() => setWizardStep(2)}>
              Next
            </button>
            <button type="button" onClick={closeWizard}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {wizardOpen && wizardStep === 2 && (
        <div className="workflow-node workflow-editor-panel">
          <span className="workflow-wizard-step">Step 2 of 3: Trigger</span>
          <strong>When should &quot;{wizardName}&quot; run?</strong>
          <div className="workflow-action-picker">
            {TRIGGER_EVENTS.map((ev) => (
              <button
                type="button"
                key={ev}
                className={`workflow-action-tile${wizardTriggerEvent === ev ? " workflow-action-tile-selected" : ""}`}
                onClick={() => setWizardTriggerEvent(ev)}
              >
                <span className="workflow-node-icon" aria-hidden="true">
                  {TRIGGER_EVENT_META[ev].icon}
                </span>
                <strong>{TRIGGER_EVENT_LABELS[ev]}</strong>
                <span>{TRIGGER_EVENT_META[ev].description}</span>
              </button>
            ))}
          </div>

          {wizardTriggerEvent && (
            <>
              <select
                value={wizardObjectType}
                onChange={(e) => {
                  setWizardObjectType(e.target.value);
                  setWizardPropertyName("");
                }}
              >
                <option value="">Trigger object...</option>
                {objectTypes.map((t) => (
                  <option key={t.id} value={t.name}>
                    {t.label}
                  </option>
                ))}
              </select>

              {wizardTriggerEvent === "property_changed" && wizardObjectTypeDef && (
                <select value={wizardPropertyName} onChange={(e) => setWizardPropertyName(e.target.value)}>
                  <option value="">Any property</option>
                  {wizardObjectTypeDef.properties.map((p) => (
                    <option key={p.id} value={p.name}>
                      {p.label}
                    </option>
                  ))}
                </select>
              )}
            </>
          )}

          <div className="inline-form">
            <button type="button" onClick={() => setWizardStep(1)}>
              Back
            </button>
            <button type="button" disabled={!wizardTriggerEvent || !wizardObjectType} onClick={() => setWizardStep(3)}>
              Next
            </button>
            <button type="button" onClick={closeWizard}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {wizardOpen && wizardStep === 3 && wizardTriggerEvent && (
        <form className="workflow-node workflow-editor-panel" onSubmit={createWorkflow}>
          <span className="workflow-wizard-step">Step 3 of 3: Review</span>
          <strong>Ready to create</strong>
          <p>
            New workflow &quot;{wizardName}&quot; - triggers when {TRIGGER_EVENT_LABELS[wizardTriggerEvent].toLowerCase()} on a{" "}
            {wizardObjectTypeDef?.label ?? wizardObjectType}
            {wizardTriggerEvent === "property_changed" && wizardPropertyName
              ? ` (specifically "${wizardObjectTypeDef?.properties.find((p) => p.name === wizardPropertyName)?.label ?? wizardPropertyName}")`
              : ""}
            . You&apos;ll add its steps next.
          </p>
          <div className="inline-form">
            <button type="button" onClick={() => setWizardStep(2)}>
              Back
            </button>
            <button type="submit" disabled={creating}>
              {creating ? "Creating..." : "Create workflow"}
            </button>
            <button type="button" onClick={closeWizard}>
              Cancel
            </button>
          </div>
        </form>
      )}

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
