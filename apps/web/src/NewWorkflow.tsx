import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { api, type ListDto } from "./api.js";
import { useObjectTypes } from "./objectTypesContext.js";

const TRIGGER_EVENTS = [
  "record_created",
  "property_changed",
  "association_created",
  "list_membership_changed",
  "email_opened",
  "email_clicked",
  "call_logged",
  "sms_received",
  "date_reached",
] as const;
type TriggerEvent = (typeof TRIGGER_EVENTS)[number];

const TRIGGER_EVENT_LABELS: Record<TriggerEvent, string> = {
  record_created: "Record is created",
  property_changed: "Property changes",
  association_created: "Association is created",
  list_membership_changed: "List membership changes",
  email_opened: "Email is opened",
  email_clicked: "Email link is clicked",
  call_logged: "Call is logged",
  sms_received: "SMS is received",
  date_reached: "A date property is reached",
};

const TRIGGER_EVENT_META: Record<TriggerEvent, { icon: string; description: string }> = {
  record_created: { icon: "\u{2795}", description: "Fires once, right when a new record of this type is created." },
  property_changed: {
    icon: "\u{270F}\u{FE0F}",
    description: "Fires whenever a property on this record type is updated - optionally only one specific property.",
  },
  association_created: { icon: "\u{1F517}", description: "Fires when this record type gets linked to another record." },
  list_membership_changed: {
    icon: "\u{1F4CB}",
    description: "Fires when a record enters or exits one of your lists (static or dynamic).",
  },
  email_opened: { icon: "\u{1F4E7}", description: "Fires the first time this record opens an email sent to them." },
  email_clicked: { icon: "\u{1F5B1}\u{FE0F}", description: "Fires the first time this record clicks a link in an email sent to them." },
  call_logged: { icon: "\u{1F4DE}", description: "Fires when a call - real or manually logged - is recorded for this record." },
  sms_received: { icon: "\u{1F4AC}", description: "Fires when this record texts your connected number." },
  date_reached: {
    icon: "\u{1F4C5}",
    description: "Fires a number of days before, on, or after a date property - renewal reminders, anniversaries, follow-ups.",
  },
};

/**
 * Creating a NEW workflow - its own 3-step wizard (name, then trigger, then
 * a review/create step). Moved to its own full page/route
 * (automation/workflows/new, added 2026-12-10, production feedback) rather
 * than rendered inline above the workflow list table (the earlier shape) -
 * the same reasoning that already moved the step-by-step builder itself
 * (WorkflowBuilder.tsx) to its own page: a multi-step flow needs more room
 * than squeezing it above a list, and feels more like a deliberate "new
 * thing" action instead of an expanding accordion on the list page.
 */
export function NewWorkflow() {
  const { objectTypes } = useObjectTypes();
  const navigate = useNavigate();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [name, setName] = useState("");
  const [triggerEvent, setTriggerEvent] = useState<TriggerEvent | null>(null);
  const [objectType, setObjectType] = useState("");
  const [propertyName, setPropertyName] = useState("");
  const [lists, setLists] = useState<ListDto[]>([]);
  const [listId, setListId] = useState("");
  const [direction, setDirection] = useState<"entered" | "exited">("entered");
  const [dateOffsetAmount, setDateOffsetAmount] = useState("0");
  const [dateOffsetDirection, setDateOffsetDirection] = useState<"before" | "on" | "after">("on");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.listLists().then(setLists).catch(() => setLists([]));
  }, []);

  const objectTypeDef = objectTypes.find((t) => t.name === objectType);
  const selectedList = lists.find((l) => l.id === listId);

  async function createWorkflow(e: FormEvent) {
    e.preventDefault();
    if (!triggerEvent) return;
    setError(null);
    setCreating(true);
    try {
      const triggerConfig =
        triggerEvent === "property_changed" && propertyName
          ? { propertyName }
          : triggerEvent === "list_membership_changed" && listId
            ? { listId, direction }
            : triggerEvent === "date_reached" && propertyName
              ? {
                  propertyName,
                  offsetDays:
                    dateOffsetDirection === "on" ? 0 : (dateOffsetDirection === "before" ? -1 : 1) * (Number(dateOffsetAmount) || 0),
                }
              : undefined;
      const created = await api.createWorkflow({
        name: name.trim(),
        triggerObjectType: objectType,
        triggerEvent,
        triggerConfig,
      });
      navigate(`/automation/workflows/${created.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create workflow");
    } finally {
      setCreating(false);
    }
  }

  return (
    <section>
      <h2>Create workflow</h2>

      {step === 1 && (
        <div className="workflow-node workflow-editor-panel">
          <span className="workflow-wizard-step">Step 1 of 3: Name</span>
          <strong>Name this workflow</strong>
          <input
            autoFocus
            placeholder="e.g. Welcome new leads"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && name.trim() && setStep(2)}
          />
          <div className="inline-form">
            <button type="button" disabled={!name.trim()} onClick={() => setStep(2)}>
              Next
            </button>
            <button type="button" onClick={() => navigate("/automation/workflows")}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="workflow-node workflow-editor-panel">
          <span className="workflow-wizard-step">Step 2 of 3: Trigger</span>
          <strong>When should &quot;{name}&quot; run?</strong>
          <div className="workflow-action-picker">
            {TRIGGER_EVENTS.map((ev) => (
              <button
                type="button"
                key={ev}
                className={`workflow-action-tile${triggerEvent === ev ? " workflow-action-tile-selected" : ""}`}
                onClick={() => setTriggerEvent(ev)}
              >
                <span className="workflow-node-icon" aria-hidden="true">
                  {TRIGGER_EVENT_META[ev].icon}
                </span>
                <strong>{TRIGGER_EVENT_LABELS[ev]}</strong>
                <span>{TRIGGER_EVENT_META[ev].description}</span>
              </button>
            ))}
          </div>

          {triggerEvent === "list_membership_changed" && (
            <>
              <select
                value={listId}
                onChange={(e) => {
                  const next = e.target.value;
                  setListId(next);
                  const list = lists.find((l) => l.id === next);
                  setObjectType(list?.objectTypeName ?? "");
                }}
              >
                <option value="">Trigger list...</option>
                {lists.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.objectTypeLabel})
                  </option>
                ))}
              </select>

              {listId && (
                <select value={direction} onChange={(e) => setDirection(e.target.value as "entered" | "exited")}>
                  <option value="entered">Record enters the list</option>
                  <option value="exited">Record exits the list</option>
                </select>
              )}
            </>
          )}

          {triggerEvent && triggerEvent !== "list_membership_changed" && (
            <>
              <select
                value={objectType}
                onChange={(e) => {
                  setObjectType(e.target.value);
                  setPropertyName("");
                }}
              >
                <option value="">Trigger object...</option>
                {objectTypes.map((t) => (
                  <option key={t.id} value={t.name}>
                    {t.label}
                  </option>
                ))}
              </select>

              {triggerEvent === "property_changed" && objectTypeDef && (
                <select value={propertyName} onChange={(e) => setPropertyName(e.target.value)}>
                  <option value="">Any property</option>
                  {objectTypeDef.properties.map((p) => (
                    <option key={p.id} value={p.name}>
                      {p.label}
                    </option>
                  ))}
                </select>
              )}

              {triggerEvent === "date_reached" && objectTypeDef && (
                <>
                  <select value={propertyName} onChange={(e) => setPropertyName(e.target.value)}>
                    <option value="">Choose a date property...</option>
                    {objectTypeDef.properties
                      .filter((p) => p.fieldType === "DATE" || p.fieldType === "DATETIME")
                      .map((p) => (
                        <option key={p.id} value={p.name}>
                          {p.label}
                        </option>
                      ))}
                  </select>
                  {propertyName && (
                    <span className="kv-row">
                      {dateOffsetDirection !== "on" && (
                        <input
                          type="number"
                          min={0}
                          value={dateOffsetAmount}
                          onChange={(e) => setDateOffsetAmount(e.target.value)}
                        />
                      )}
                      <select value={dateOffsetDirection} onChange={(e) => setDateOffsetDirection(e.target.value as typeof dateOffsetDirection)}>
                        <option value="before">day(s) before</option>
                        <option value="on">on the day of</option>
                        <option value="after">day(s) after</option>
                      </select>
                    </span>
                  )}
                </>
              )}
            </>
          )}

          <div className="inline-form">
            <button type="button" onClick={() => setStep(1)}>
              Back
            </button>
            <button
              type="button"
              disabled={!triggerEvent || !objectType || (triggerEvent === "date_reached" && !propertyName)}
              onClick={() => setStep(3)}
            >
              Next
            </button>
            <button type="button" onClick={() => navigate("/automation/workflows")}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {step === 3 && triggerEvent && (
        <form className="workflow-node workflow-editor-panel" onSubmit={createWorkflow}>
          <span className="workflow-wizard-step">Step 3 of 3: Review</span>
          <strong>Ready to create</strong>
          <p>
            {triggerEvent === "list_membership_changed" ? (
              <>
                New workflow &quot;{name}&quot; - triggers when a record {direction} the list &quot;
                {selectedList?.name ?? listId}&quot;. You&apos;ll add its steps next.
              </>
            ) : triggerEvent === "date_reached" ? (
              <>
                New workflow &quot;{name}&quot; - triggers{" "}
                {dateOffsetDirection === "on"
                  ? "on the day of"
                  : `${Number(dateOffsetAmount) || 0} day(s) ${dateOffsetDirection}`}{" "}
                &quot;{objectTypeDef?.properties.find((p) => p.name === propertyName)?.label ?? propertyName}&quot; on a{" "}
                {objectTypeDef?.label ?? objectType}. You&apos;ll add its steps next.
              </>
            ) : (
              <>
                New workflow &quot;{name}&quot; - triggers when {TRIGGER_EVENT_LABELS[triggerEvent].toLowerCase()} on a{" "}
                {objectTypeDef?.label ?? objectType}
                {triggerEvent === "property_changed" && propertyName
                  ? ` (specifically "${objectTypeDef?.properties.find((p) => p.name === propertyName)?.label ?? propertyName}")`
                  : ""}
                . You&apos;ll add its steps next.
              </>
            )}
          </p>
          <div className="inline-form">
            <button type="button" onClick={() => setStep(2)}>
              Back
            </button>
            <button type="submit" disabled={creating}>
              {creating ? "Creating..." : "Create workflow"}
            </button>
            <button type="button" onClick={() => navigate("/automation/workflows")}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {error && <p className="error">{error}</p>}
    </section>
  );
}
