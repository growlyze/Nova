import { Fragment, useEffect, useState, type FormEvent } from "react";
import { api, LIST_OPERATORS, type CrmRecordDto, type ListFilterCondition, type ListOperator, type ScopeConfigDto, type WorkflowDto } from "./api.js";
import { useObjectTypes } from "./objectTypesContext.js";

const TRIGGER_EVENTS = ["record_created", "property_changed", "association_created"] as const;
type TriggerEvent = (typeof TRIGGER_EVENTS)[number];

const ACTION_TYPES = ["update_property", "create_record", "create_association", "send_email", "call_webhook", "run_code"] as const;
type ActionType = (typeof ACTION_TYPES)[number];

function describeConfig(actionType: string, config: Record<string, unknown>): string {
  switch (actionType) {
    case "update_property":
      return `set ${config.propertyName} = ${String(config.value)}`;
    case "create_record":
      return `create ${config.objectTypeName}`;
    case "create_association":
      return `associate with ${config.toObjectType} as "${config.label}"`;
    case "send_email":
      return `email: ${config.subject}`;
    case "call_webhook":
      return `POST to ${config.url}`;
    case "run_code":
      return `run sandboxed code (${String(config.code).length} chars)`;
    default:
      return actionType;
  }
}

export function Workflows() {
  const { objectTypes } = useObjectTypes();
  const [workflows, setWorkflows] = useState<WorkflowDto[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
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
      setName("");
      setTriggerObjectType("");
      setPropertyFilter("");
      await refresh();
      setExpandedId(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create workflow");
    }
  }

  async function toggleActive(workflow: WorkflowDto) {
    await api.setWorkflowActive(workflow.id, !workflow.isActive);
    refresh();
  }

  async function remove(workflowId: string) {
    await api.deleteWorkflow(workflowId);
    if (expandedId === workflowId) setExpandedId(null);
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
              {ev}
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
            <th></th>
          </tr>
        </thead>
        <tbody>
          {workflows.map((w) => (
            <Fragment key={w.id}>
              <tr className="clickable-row" onClick={() => setExpandedId(expandedId === w.id ? null : w.id)}>
                <td>{w.name}</td>
                <td>
                  {w.triggerEvent} on {w.triggerObjectType}
                </td>
                <td>{w.actions.length}</td>
                <td>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleActive(w);
                    }}
                  >
                    {w.isActive ? "Deactivate" : "Activate"}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      remove(w.id);
                    }}
                  >
                    Delete
                  </button>
                </td>
              </tr>
              {expandedId === w.id && (
                <tr>
                  <td colSpan={4}>
                    <WorkflowDetail workflow={w} onChanged={refresh} />
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
          {workflows.length === 0 && (
            <tr>
              <td colSpan={4}>No workflows yet.</td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}

function WorkflowDetail({ workflow, onChanged }: { workflow: WorkflowDto; onChanged: () => void }) {
  const { objectTypes } = useObjectTypes();
  const [actionType, setActionType] = useState<ActionType>("update_property");
  const [scopeTarget, setScopeTarget] = useState<"self" | "associated">("self");
  const [scopeLabel, setScopeLabel] = useState("");
  const [error, setError] = useState<string | null>(null);

  const [propName, setPropName] = useState("");
  const [propValue, setPropValue] = useState("");
  const [createObjType, setCreateObjType] = useState("");
  const [createProps, setCreateProps] = useState<{ key: string; value: string }[]>([{ key: "", value: "" }]);
  const [assocObjType, setAssocObjType] = useState("");
  const [assocRecordOptions, setAssocRecordOptions] = useState<CrmRecordDto[]>([]);
  const [assocToRecordId, setAssocToRecordId] = useState("");
  const [assocLabel, setAssocLabel] = useState("");
  const [emailSubject, setEmailSubject] = useState("");
  const [emailBody, setEmailBody] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [code, setCode] = useState("");
  const [useCondition, setUseCondition] = useState(false);
  const [condProperty, setCondProperty] = useState("");
  const [condOperator, setCondOperator] = useState<ListOperator>("equals");
  const [condValue, setCondValue] = useState("");

  async function onPickAssocObjType(name: string) {
    setAssocObjType(name);
    setAssocToRecordId("");
    setAssocRecordOptions(name ? await api.listRecords(name) : []);
  }

  function updatePropRow(index: number, field: "key" | "value", value: string) {
    setCreateProps((rows) => rows.map((r, i) => (i === index ? { ...r, [field]: value } : r)));
  }

  function buildConfig(): unknown {
    switch (actionType) {
      case "update_property":
        return { propertyName: propName, value: propValue };
      case "create_record": {
        const properties: Record<string, string> = {};
        for (const row of createProps) {
          if (row.key) properties[row.key] = row.value;
        }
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
    }
  }

  function resetFields() {
    setPropName("");
    setPropValue("");
    setCreateObjType("");
    setCreateProps([{ key: "", value: "" }]);
    setAssocObjType("");
    setAssocRecordOptions([]);
    setAssocToRecordId("");
    setAssocLabel("");
    setEmailSubject("");
    setEmailBody("");
    setWebhookUrl("");
    setCode("");
    setScopeTarget("self");
    setScopeLabel("");
    setUseCondition(false);
    setCondProperty("");
    setCondOperator("equals");
    setCondValue("");
  }

  async function addAction(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const scopeConfig: ScopeConfigDto =
        scopeTarget === "associated" ? { target: "associated", label: scopeLabel } : { target: "self" };
      const condition: ListFilterCondition | undefined =
        useCondition && condProperty
          ? { property: condProperty, operator: condOperator, value: condOperator === "is_empty" || condOperator === "is_not_empty" ? undefined : condValue }
          : undefined;
      await api.addWorkflowAction(workflow.id, { actionType, config: buildConfig(), scopeConfig, condition });
      resetFields();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add action");
    }
  }

  async function removeAction(actionId: string) {
    await api.removeWorkflowAction(workflow.id, actionId);
    onChanged();
  }

  return (
    <div className="workflow-detail">
      <h4>Actions (run in order)</h4>
      <ol>
        {workflow.actions.map((a) => (
          <li key={a.id}>
            <strong>{a.actionType}</strong> - {describeConfig(a.actionType, a.config)} (
            <em>{a.scopeConfig.target === "associated" ? `associated: ${a.scopeConfig.label}` : "self"}</em>)
            {a.condition && (
              <>
                {" "}
                <em>
                  if {a.condition.property} {a.condition.operator}
                  {a.condition.value !== undefined ? ` "${a.condition.value}"` : ""}
                </em>
              </>
            )}
            <button type="button" onClick={() => removeAction(a.id)}>
              Remove
            </button>
          </li>
        ))}
        {workflow.actions.length === 0 && <li>No actions yet.</li>}
      </ol>

      <h4>Add action</h4>
      <form className="inline-form workflow-action-form" onSubmit={addAction}>
        <select value={actionType} onChange={(e) => setActionType(e.target.value as ActionType)}>
          {ACTION_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>

        {actionType === "update_property" && (
          <>
            <input placeholder="property name" value={propName} onChange={(e) => setPropName(e.target.value)} />
            <input placeholder="new value" value={propValue} onChange={(e) => setPropValue(e.target.value)} />
          </>
        )}

        {actionType === "create_record" && (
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

        {actionType === "create_association" && (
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
            <input placeholder="label" value={assocLabel} onChange={(e) => setAssocLabel(e.target.value)} />
          </>
        )}

        {actionType === "send_email" && (
          <>
            <input placeholder="subject ({{property}} ok)" value={emailSubject} onChange={(e) => setEmailSubject(e.target.value)} />
            <input placeholder="body ({{property}} ok)" value={emailBody} onChange={(e) => setEmailBody(e.target.value)} />
          </>
        )}

        {actionType === "call_webhook" && (
          <input placeholder="https://your-endpoint.example.com/hook" value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} />
        )}

        {actionType === "run_code" && (
          <div style={{ flexBasis: "100%" }}>
            <p className="nova-hint">
              Runs in a locked-down sandbox: no network, no filesystem, no access to the rest of this app - just a{" "}
              <code>properties</code> object with the record's current values. End with a plain object to set properties, e.g.{" "}
              <code>{"({ full_name: properties.first_name + ' ' + properties.last_name })"}</code>
            </p>
            <textarea
              placeholder="({ full_name: properties.first_name + ' ' + properties.last_name })"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              rows={4}
              style={{ width: "100%", fontFamily: "monospace" }}
            />
          </div>
        )}

        <select value={scopeTarget} onChange={(e) => setScopeTarget(e.target.value as "self" | "associated")}>
          <option value="self">scope: self</option>
          <option value="associated">scope: associated</option>
        </select>
        {scopeTarget === "associated" && (
          <input placeholder="association label" value={scopeLabel} onChange={(e) => setScopeLabel(e.target.value)} />
        )}

        <label>
          <input type="checkbox" checked={useCondition} onChange={(e) => setUseCondition(e.target.checked)} /> only if
        </label>
        {useCondition && (
          <>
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
          </>
        )}

        <button type="submit">Add action</button>
      </form>
      {error && <p className="error">{error}</p>}
    </div>
  );
}
