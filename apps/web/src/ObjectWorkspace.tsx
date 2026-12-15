import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  api,
  LIST_OPERATORS,
  type AssociationDto,
  type BulkActionInput,
  type CrmRecordDto,
  type EmailSequenceDto,
  type ImportSummaryDto,
  type ListDto,
  type ListFilterCondition,
  type ListOperator,
  type ObjectTypeDto,
  type PropertyDefinitionDto,
  type PropertyHistoryDto,
  type TeamDto,
  type UserDto,
} from "./api.js";
import { useObjectTypes } from "./objectTypesContext.js";
import { RecordTimeline } from "./RecordTimeline.js";
import { EngagementComposer } from "./EngagementComposer.js";
import { EmailComposer } from "./EmailComposer.js";
import { SmsThread } from "./SmsThread.js";
import { SlaCountdown } from "./SlaCountdown.js";
import { CampaignAssets } from "./CampaignAssets.js";
import { CompanyHierarchy } from "./CompanyHierarchy.js";
import { DealSplits } from "./DealSplits.js";
import { DealLineItems } from "./DealLineItems.js";
import { RecordSidebar } from "./RecordSidebar.js";
import { PlaybookPanel } from "./PlaybookPanel.js";
import { coerceProperties, DuplicateWarning, PropertyInput, useUsersIfNeeded } from "./propertyFields.js";

const PAGE_SIZE = 50;

/** Teams are tenant-wide and cheap - fetched once per workspace view
 * regardless of object type, since any object can be team-restricted. The
 * picker only renders when there's at least one team to pick, so a tenant
 * that's never created one sees no new UI at all. */
function useTeams(): TeamDto[] {
  const [teams, setTeams] = useState<TeamDto[]>([]);
  useEffect(() => {
    api.listTeams().then(setTeams).catch(() => setTeams([]));
  }, []);
  return teams;
}

function VisibilityPicker({
  teams,
  value,
  onChange,
}: {
  teams: TeamDto[];
  value: string;
  onChange: (value: string) => void;
}) {
  if (teams.length === 0) return null;
  return (
    <label className="visibility-picker">
      <span>Visible to</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Everyone</option>
        {teams.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name} only
          </option>
        ))}
      </select>
    </label>
  );
}

export function ObjectWorkspace() {
  const { objectTypeName, id } = useParams<{ objectTypeName: string; id?: string }>();
  const navigate = useNavigate();
  const { getByName, loading: typesLoading } = useObjectTypes();
  const objectType = objectTypeName ? getByName(objectTypeName) : undefined;

  if (typesLoading) return <p>Loading...</p>;
  if (!objectType) return <p className="error">Unknown object type "{objectTypeName}".</p>;

  return id ? (
    <RecordDetail objectType={objectType} recordId={id} onBack={() => navigate(`/objects/${objectTypeName}`)} />
  ) : (
    <ObjectList objectType={objectType} />
  );
}

/** A USER property stores a User.id (see FieldType.USER in schema.prisma) -
 * this resolves it back to a display name for read-only contexts (the list
 * table), same lookup PropertyInput uses for the editable <select>. */
const STATUS_PILL_COLORS = 6;

/** Stable per-value hash, not random - the same choice always gets the
 * same color within a render (and across renders), which is what makes it
 * useful for telling values apart at a glance rather than just noise. */
function statusPillColorIndex(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i++) hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  return hash % STATUS_PILL_COLORS;
}

function formatEnumLabel(value: string): string {
  return value.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function displayValue(property: PropertyDefinitionDto, raw: unknown, users: UserDto[]) {
  if (property.fieldType === "USER" && raw) {
    return users.find((u) => u.id === raw)?.name ?? String(raw);
  }
  if (property.fieldType === "ENUM" && raw) {
    const value = String(raw);
    return <span className={`status-pill status-pill-${statusPillColorIndex(value)}`}>{formatEnumLabel(value)}</span>;
  }
  if (property.fieldType === "MULTI_SELECT") {
    const values = Array.isArray(raw) ? raw : [];
    if (values.length === 0) return "";
    return (
      <>
        {values.map((v) => (
          <span key={String(v)} className={`status-pill status-pill-${statusPillColorIndex(String(v))}`}>
            {formatEnumLabel(String(v))}
          </span>
        ))}
      </>
    );
  }
  if (property.fieldType === "CALCULATION") {
    const num = typeof raw === "number" ? raw : Number(raw);
    return Number.isFinite(num) ? String(Math.round(num * 100) / 100) : "";
  }
  if (property.fieldType === "FILE" && raw) {
    return (
      <a href={String(raw)} target="_blank" rel="noreferrer">
        File
      </a>
    );
  }
  return String(raw ?? "");
}

function activeFilterConfig(conditions: ListFilterCondition[]): { match: "all" | "any"; conditions: ListFilterCondition[] } | null {
  const real = conditions.filter((c) => c.property);
  return real.length > 0 ? { match: "all", conditions: real } : null;
}

/** HubSpot-style filter builder for the object list - property/operator/
 * value rows, ANY added condition narrows the view. Values stay plain text
 * inputs (matches Lists.tsx's own filter builder) rather than per-type
 * widgets - the backend's matchesCondition already coerces for comparison,
 * so this doesn't need to know a property's field type to be useful. */
/** HubSpot-style column editor - a checkbox per property to show/hide it as
 * a column, plus up/down reorder buttons for the checked ones. No
 * drag-and-drop library (this codebase doesn't have one) - same
 * inline-panel, plain-button convention as FilterBar below. */
function ColumnEditor({
  properties,
  visibleColumns,
  onChange,
  onApply,
  onResetAll,
  onClose,
}: {
  properties: PropertyDefinitionDto[];
  visibleColumns: string[];
  onChange: (next: string[]) => void;
  onApply: () => void;
  onResetAll: () => void;
  onClose: () => void;
}) {
  function toggle(name: string, checked: boolean) {
    if (checked) onChange([...visibleColumns, name]);
    else onChange(visibleColumns.filter((c) => c !== name));
  }

  function move(name: string, direction: -1 | 1) {
    const index = visibleColumns.indexOf(name);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= visibleColumns.length) return;
    const next = [...visibleColumns];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  }

  return (
    <div className="column-editor">
      <ul className="column-editor-list">
        {properties.map((p) => {
          const checked = visibleColumns.includes(p.name);
          const index = visibleColumns.indexOf(p.name);
          return (
            <li key={p.id} className="column-editor-row">
              <label>
                <input type="checkbox" checked={checked} onChange={(e) => toggle(p.name, e.target.checked)} />
                {p.label}
              </label>
              {checked && (
                <span className="column-editor-reorder">
                  <button type="button" disabled={index === 0} onClick={() => move(p.name, -1)} aria-label={`Move ${p.label} up`}>
                    ▲
                  </button>
                  <button
                    type="button"
                    disabled={index === visibleColumns.length - 1}
                    onClick={() => move(p.name, 1)}
                    aria-label={`Move ${p.label} down`}
                  >
                    ▼
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <div className="column-editor-actions">
        <button type="button" onClick={onResetAll}>
          Reset to all columns
        </button>
        <button type="button" onClick={onApply}>
          Apply
        </button>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}

/** The property/operator/value rows shared by FilterBar (ad hoc "All <type>"
 * filtering) and ViewEditor (building a saved view's filter) - pulled out
 * once ViewEditor became a second real caller, same "extract on the second
 * use" convention as lib/conditionMatching.ts's matchesCondition. */
function ConditionRows({
  properties,
  conditions,
  onChange,
}: {
  properties: PropertyDefinitionDto[];
  conditions: ListFilterCondition[];
  onChange: (next: ListFilterCondition[]) => void;
}) {
  function update(index: number, patch: Partial<ListFilterCondition>) {
    onChange(conditions.map((c, i) => (i === index ? { ...c, ...patch } : c)));
  }

  return (
    <>
      {conditions.map((c, i) => (
        <span key={i} className="kv-row">
          <select value={c.property} onChange={(e) => update(i, { property: e.target.value })}>
            <option value="">Filter by property...</option>
            {properties.map((p) => (
              <option key={p.id} value={p.name}>
                {p.label}
              </option>
            ))}
          </select>
          <select value={c.operator} onChange={(e) => update(i, { operator: e.target.value as ListOperator })}>
            {LIST_OPERATORS.map((op) => (
              <option key={op} value={op}>
                {op}
              </option>
            ))}
          </select>
          {c.operator !== "is_empty" && c.operator !== "is_not_empty" && (
            <input placeholder="value" value={c.value ?? ""} onChange={(e) => update(i, { value: e.target.value })} />
          )}
          {conditions.length > 1 && (
            <button type="button" onClick={() => onChange(conditions.filter((_, idx) => idx !== i))}>
              Remove
            </button>
          )}
        </span>
      ))}
      <button type="button" onClick={() => onChange([...conditions, { property: "", operator: "equals", value: "" }])}>
        + Filter
      </button>
    </>
  );
}

function FilterBar({
  properties,
  conditions,
  onChange,
  onSaveView,
  onClear,
}: {
  properties: PropertyDefinitionDto[];
  conditions: ListFilterCondition[];
  onChange: (next: ListFilterCondition[]) => void;
  onSaveView: () => void;
  onClear: () => void;
}) {
  const hasActiveCondition = conditions.some((c) => c.property);

  return (
    <div className="filter-bar">
      <ConditionRows properties={properties} conditions={conditions} onChange={onChange} />
      {hasActiveCondition && (
        <>
          <button type="button" onClick={onSaveView}>
            Save as view
          </button>
          <button type="button" onClick={onClear}>
            Clear filters
          </button>
        </>
      )}
    </div>
  );
}

/** Explicit, dedicated "create a saved view" panel (added 2026-12-10,
 * production feedback) - replaces the old flow where the only way to save
 * a view was to first build an ad hoc filter, then answer a native
 * window.prompt() for its name. This lets a user name a view and pick its
 * columns up front, with an optional filter (an empty condition list means
 * "every record" - matchesFilter's own vacuous-true case, so a view can be
 * just a different column set with zero filtering, which the old flow
 * couldn't express at all without at least one fake-harmless condition). */
function ViewEditor({
  properties,
  name,
  onNameChange,
  columns,
  onColumnsChange,
  conditions,
  onConditionsChange,
  onCreate,
  onClose,
}: {
  properties: PropertyDefinitionDto[];
  name: string;
  onNameChange: (value: string) => void;
  columns: string[];
  onColumnsChange: (next: string[]) => void;
  conditions: ListFilterCondition[];
  onConditionsChange: (next: ListFilterCondition[]) => void;
  onCreate: () => void;
  onClose: () => void;
}) {
  function toggleColumn(propertyName: string, checked: boolean) {
    if (checked) onColumnsChange([...columns, propertyName]);
    else onColumnsChange(columns.filter((c) => c !== propertyName));
  }

  return (
    <div className="view-editor">
      <strong>New view</strong>
      <input autoFocus placeholder='View name (e.g. "Unqualified leads")' value={name} onChange={(e) => onNameChange(e.target.value)} />
      <p className="view-editor-section-label">Columns</p>
      <ul className="column-editor-list">
        {properties.map((p) => (
          <li key={p.id} className="column-editor-row">
            <label>
              <input type="checkbox" checked={columns.includes(p.name)} onChange={(e) => toggleColumn(p.name, e.target.checked)} />
              {p.label}
            </label>
          </li>
        ))}
      </ul>
      <p className="view-editor-section-label">Filter (optional - leave blank to include every record)</p>
      <div className="filter-bar">
        <ConditionRows properties={properties} conditions={conditions} onChange={onConditionsChange} />
      </div>
      <div className="column-editor-actions">
        <button type="button" disabled={!name.trim()} onClick={onCreate}>
          Create view
        </button>
        <button type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
}

type BulkAction = "update" | "delete" | "add_to_list" | "remove_from_list" | "enroll_in_sequence";

/** HubSpot-style checkbox-select bulk action bar - appears once at least one
 * row is checked. One action at a time (a <select> of the five supported
 * actions), with the action-specific inputs shown inline below it, same
 * "pick a mode, then show that mode's fields" shape as WorkflowBuilder's
 * action forms. */
function BulkActionBar({
  objectType,
  users,
  selectedCount,
  lists,
  sequences,
  action,
  onActionChange,
  propertyName,
  onPropertyNameChange,
  propertyValue,
  onPropertyValueChange,
  listId,
  onListIdChange,
  sequenceId,
  onSequenceIdChange,
  running,
  resultSummary,
  onApply,
  onClear,
}: {
  objectType: ObjectTypeDto;
  users: UserDto[];
  selectedCount: number;
  lists: ListDto[];
  sequences: EmailSequenceDto[];
  action: BulkAction;
  onActionChange: (action: BulkAction) => void;
  propertyName: string;
  onPropertyNameChange: (name: string) => void;
  propertyValue: string;
  onPropertyValueChange: (value: string) => void;
  listId: string;
  onListIdChange: (id: string) => void;
  sequenceId: string;
  onSequenceIdChange: (id: string) => void;
  running: boolean;
  resultSummary: string | null;
  onApply: () => void;
  onClear: () => void;
}) {
  const editableProperties = objectType.properties.filter((p) => p.fieldType !== "CALCULATION");
  const staticLists = lists.filter((l) => l.type === "STATIC");
  const selectedProperty = editableProperties.find((p) => p.name === propertyName);

  return (
    <div className="bulk-action-bar">
      <strong>{selectedCount} selected</strong>
      <select value={action} onChange={(e) => onActionChange(e.target.value as BulkAction)}>
        <option value="update">Edit property</option>
        <option value="delete">Delete</option>
        <option value="add_to_list">Add to list</option>
        <option value="remove_from_list">Remove from list</option>
        <option value="enroll_in_sequence">Enroll in sequence</option>
      </select>

      {action === "update" && (
        <>
          <select value={propertyName} onChange={(e) => onPropertyNameChange(e.target.value)}>
            <option value="">Choose a property...</option>
            {editableProperties.map((p) => (
              <option key={p.id} value={p.name}>
                {p.label}
              </option>
            ))}
          </select>
          {selectedProperty && (
            <PropertyInput property={selectedProperty} value={propertyValue} onChange={onPropertyValueChange} users={users} />
          )}
        </>
      )}

      {(action === "add_to_list" || action === "remove_from_list") && (
        <select value={listId} onChange={(e) => onListIdChange(e.target.value)}>
          <option value="">Choose a list...</option>
          {staticLists.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      )}

      {action === "enroll_in_sequence" && (
        <select value={sequenceId} onChange={(e) => onSequenceIdChange(e.target.value)}>
          <option value="">Choose a sequence...</option>
          {sequences.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      )}

      <button type="button" disabled={running} onClick={onApply} className={action === "delete" ? "danger-button" : undefined}>
        {running ? "Working..." : action === "delete" ? "Delete selected" : "Apply"}
      </button>
      <button type="button" onClick={onClear}>
        Clear selection
      </button>
      {resultSummary && <span className="bulk-action-result">{resultSummary}</span>}
    </div>
  );
}

/** Recycle bin panel (added 2026-12-12) - see "Recycle bin / restore
 * deleted records" in docs/ARCHITECTURE.md. Deliberately a small separate
 * list rather than reusing ObjectList's full table (columns/filters/sort)
 * - the bin is a short-lived "undo a mistake" view, not a place anyone
 * browses or filters at length. */
function DeletedRecordsPanel({ objectType, onRestored }: { objectType: ObjectTypeDto; onRestored: () => void }) {
  const [records, setRecords] = useState<CrmRecordDto[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      const result = await api.listDeletedRecords(objectType.name);
      setRecords(result);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load recently deleted records");
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [objectType.id]);

  async function restore(id: string) {
    try {
      await api.restoreRecord(objectType.name, id);
      await load();
      onRestored();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to restore record");
    }
  }

  async function purgeForever(id: string) {
    if (!window.confirm("Permanently delete this record? This can't be undone.")) return;
    try {
      await api.purgeRecord(objectType.name, id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to permanently delete record");
    }
  }

  return (
    <section className="deleted-records-panel">
      <h3>Recently deleted {objectType.pluralLabel.toLowerCase()}</h3>
      <p className="nova-hint">Deleted records are kept here for 90 days, then permanently erased.</p>
      {error && <p className="error">{error}</p>}
      {records.length === 0 ? (
        <p>Nothing in the recycle bin.</p>
      ) : (
        <ul className="property-list">
          {records.map((r) => (
            <li key={r.id}>
              <span>{r.primaryLabel ?? r.id}</span>
              {r.deletedAt && <span className="nova-hint"> - deleted {new Date(r.deletedAt).toLocaleString()}</span>}
              <button type="button" onClick={() => restore(r.id)}>
                Restore
              </button>
              <button type="button" className="danger-button" onClick={() => purgeForever(r.id)}>
                Delete forever
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ObjectList({ objectType }: { objectType: ObjectTypeDto }) {
  const users = useUsersIfNeeded(objectType);
  const teams = useTeams();
  const navigate = useNavigate();
  const [records, setRecords] = useState<CrmRecordDto[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [views, setViews] = useState<ListDto[]>([]);
  const [activeViewId, setActiveViewId] = useState<string | null>(null);
  const [conditions, setConditions] = useState<ListFilterCondition[]>([{ property: "", operator: "equals", value: "" }]);
  const [sort, setSort] = useState<{ property: string; dir: "asc" | "desc" } | null>(null);
  const [newValues, setNewValues] = useState<Record<string, string>>({});
  const [newVisibleTeamId, setNewVisibleTeamId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [importSummary, setImportSummary] = useState<ImportSummaryDto | null>(null);
  const [importing, setImporting] = useState(false);
  const [visibleColumns, setVisibleColumns] = useState<string[]>(objectType.properties.map((p) => p.name));
  const [columnEditorOpen, setColumnEditorOpen] = useState(false);
  const [viewEditorOpen, setViewEditorOpen] = useState(false);
  const [viewEditorName, setViewEditorName] = useState("");
  const [viewEditorColumns, setViewEditorColumns] = useState<string[]>([]);
  const [viewEditorConditions, setViewEditorConditions] = useState<ListFilterCondition[]>([
    { property: "", operator: "equals", value: "" },
  ]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [sequences, setSequences] = useState<EmailSequenceDto[]>([]);
  const [bulkAction, setBulkAction] = useState<BulkAction>("update");
  const [bulkPropertyName, setBulkPropertyName] = useState("");
  const [bulkPropertyValue, setBulkPropertyValue] = useState("");
  const [bulkListId, setBulkListId] = useState("");
  const [bulkSequenceId, setBulkSequenceId] = useState("");
  const [bulkRunning, setBulkRunning] = useState(false);
  const [bulkResultSummary, setBulkResultSummary] = useState<string | null>(null);
  const [deletedPanelOpen, setDeletedPanelOpen] = useState(false);

  async function refreshViews() {
    try {
      const all = await api.listLists();
      setViews(all.filter((l) => l.objectTypeName === objectType.name));
    } catch {
      setViews([]);
    }
  }

  async function refreshSequences() {
    try {
      const all = await api.listSequences();
      setSequences(all.filter((s) => s.objectType === objectType.name));
    } catch {
      setSequences([]);
    }
  }

  async function refresh(skip = 0) {
    try {
      const filter = activeFilterConfig(conditions);
      const result = activeViewId
        ? await api.getListRecords(activeViewId)
        : await api.listRecords(objectType.name, { filter: filter ?? undefined, take: PAGE_SIZE, skip });
      setRecords((prev) => (skip > 0 ? [...prev, ...result] : result));
      // A saved view always returns its full membership (no pagination) -
      // only the ad-hoc "All"/filtered path can have more pages.
      setHasMore(!activeViewId && result.length === PAGE_SIZE);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load records");
    }
  }

  useEffect(() => {
    setNewValues({});
    setImportSummary(null);
    setActiveViewId(null);
    setConditions([{ property: "", operator: "equals", value: "" }]);
    setSort(null);
    refreshViews();
    refreshSequences();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [objectType.id]);

  useEffect(() => {
    refresh(0);
    // A different object type or view means a different set of rows, so a
    // selection built against the old set no longer makes sense to keep.
    setSelectedIds(new Set());
    setBulkResultSummary(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [objectType.id, activeViewId]);

  // Resolves which columns to show: a saved view's own `columns` (set via
  // the column editor below), or this user's ObjectListPreference for the
  // default "All <objects>" tab, or (either way, when neither exists yet)
  // every property - exactly today's behavior, so nothing regresses.
  useEffect(() => {
    let cancelled = false;
    const allNames = objectType.properties.map((p) => p.name);

    async function loadColumns() {
      if (activeViewId) {
        const view = views.find((v) => v.id === activeViewId);
        const cols = view?.columns?.filter((c) => allNames.includes(c));
        if (!cancelled) setVisibleColumns(cols && cols.length > 0 ? cols : allNames);
        return;
      }
      try {
        const pref = await api.getObjectListPreference(objectType.name);
        const cols = pref.columns?.filter((c) => allNames.includes(c));
        if (!cancelled) setVisibleColumns(cols && cols.length > 0 ? cols : allNames);
      } catch {
        if (!cancelled) setVisibleColumns(allNames);
      }
    }

    loadColumns();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [objectType.id, activeViewId, views]);

  async function applyFilter() {
    await refresh(0);
  }

  async function persistColumns(cols: string[] | null) {
    try {
      if (activeViewId) {
        const updated = await api.updateListColumns(activeViewId, cols);
        setViews((prev) => prev.map((v) => (v.id === updated.id ? updated : v)));
      } else {
        const allNames = objectType.properties.map((p) => p.name);
        await api.setObjectListPreference(objectType.name, cols ?? allNames);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save columns");
    }
  }

  function applyColumns() {
    persistColumns(visibleColumns);
    setColumnEditorOpen(false);
  }

  function resetColumns() {
    const allNames = objectType.properties.map((p) => p.name);
    setVisibleColumns(allNames);
    persistColumns(null);
  }

/** Opens the dedicated ViewEditor panel instead of an ad hoc window.prompt()
   - blank for "+ New view", pre-filled with the current ad hoc filter/
   columns when opened via FilterBar's "Save as view" shortcut. */
  function openViewEditor(prefill?: { conditions: ListFilterCondition[]; columns: string[] }) {
    setViewEditorName("");
    setViewEditorColumns(prefill?.columns ?? objectType.properties.map((p) => p.name));
    setViewEditorConditions(prefill?.conditions ?? [{ property: "", operator: "equals", value: "" }]);
    setViewEditorOpen(true);
  }

  async function createViewFromEditor() {
    if (!viewEditorName.trim()) return;
    const filter = activeFilterConfig(viewEditorConditions) ?? { match: "all" as const, conditions: [] };
    try {
      const created = await api.createList({
        objectTypeName: objectType.name,
        name: viewEditorName.trim(),
        type: "DYNAMIC",
        filterConfig: filter,
        columns: viewEditorColumns,
      });
      await refreshViews();
      setActiveViewId(created.id);
      setViewEditorOpen(false);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save view");
    }
  }

  async function deleteView(viewId: string) {
    if (!window.confirm("Delete this view? This doesn't delete the records in it.")) return;
    await api.deleteList(viewId);
    if (activeViewId === viewId) setActiveViewId(null);
    await refreshViews();
  }

  function clearFilter() {
    setConditions([{ property: "", operator: "equals", value: "" }]);
    setActiveViewId(null);
    refresh(0);
  }

  function toggleSort(propertyName: string) {
    setSort((prev) =>
      prev?.property === propertyName ? { property: propertyName, dir: prev.dir === "asc" ? "desc" : "asc" } : { property: propertyName, dir: "asc" },
    );
  }

  const sortedRecords = useMemo(() => {
    if (!sort) return records;
    const copy = [...records];
    copy.sort((a, b) => {
      const av = String(a.properties[sort.property] ?? "");
      const bv = String(b.properties[sort.property] ?? "");
      const cmp = av.localeCompare(bv, undefined, { numeric: true });
      return sort.dir === "asc" ? cmp : -cmp;
    });
    return copy;
  }, [records, sort]);

  const columnProps = useMemo(() => {
    const byName = new Map(objectType.properties.map((p) => [p.name, p]));
    const resolved = visibleColumns.map((name) => byName.get(name)).filter((p): p is PropertyDefinitionDto => !!p);
    return resolved.length > 0 ? resolved : objectType.properties;
  }, [objectType.properties, visibleColumns]);

  async function createRecord(e: FormEvent) {
    e.preventDefault();
    try {
      await api.createRecord(objectType.name, coerceProperties(objectType.properties, newValues), newVisibleTeamId || null);
      setNewValues({});
      setNewVisibleTeamId("");
      setError(null);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create record");
    }
  }

  async function exportCsv() {
    try {
      const csv = await api.exportRecordsCsv(objectType.name);
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${objectType.name}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to export");
    }
  }

  async function importCsv(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setImporting(true);
    setImportSummary(null);
    try {
      const csvText = await file.text();
      const summary = await api.importRecordsCsv(objectType.name, csvText);
      setImportSummary(summary);
      setError(null);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to import");
    } finally {
      setImporting(false);
    }
  }

  function toggleSelected(id: string, checked: boolean) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function toggleSelectAll(checked: boolean) {
    setSelectedIds(checked ? new Set(sortedRecords.map((r) => r.id)) : new Set());
  }

  async function applyBulkAction() {
    if (selectedIds.size === 0) return;
    const recordIds = [...selectedIds];
    let input: BulkActionInput;
    if (bulkAction === "update") {
      if (!bulkPropertyName) {
        setError("Choose a property to edit first");
        return;
      }
      const properties = coerceProperties(objectType.properties, { [bulkPropertyName]: bulkPropertyValue });
      if (Object.keys(properties).length === 0) {
        setError("Enter a value to apply");
        return;
      }
      input = { action: "update", recordIds, properties };
    } else if (bulkAction === "delete") {
      if (!window.confirm(`Delete ${recordIds.length} ${objectType.pluralLabel.toLowerCase()}? This can't be undone.`)) return;
      input = { action: "delete", recordIds };
    } else if (bulkAction === "add_to_list" || bulkAction === "remove_from_list") {
      if (!bulkListId) {
        setError("Choose a list first");
        return;
      }
      input = { action: bulkAction, recordIds, listId: bulkListId };
    } else {
      if (!bulkSequenceId) {
        setError("Choose a sequence first");
        return;
      }
      input = { action: "enroll_in_sequence", recordIds, sequenceId: bulkSequenceId };
    }

    setBulkRunning(true);
    setBulkResultSummary(null);
    try {
      const result = await api.bulkRecordAction(objectType.name, input);
      const failed = result.results.filter((r) => !r.ok);
      setBulkResultSummary(
        failed.length === 0
          ? `Done: ${result.results.length} record(s) updated.`
          : `${result.results.length - failed.length} succeeded, ${failed.length} failed (${failed[0].error}).`,
      );
      setError(null);
      setSelectedIds(new Set());
      setBulkPropertyValue("");
      await refresh(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bulk action failed");
    } finally {
      setBulkRunning(false);
    }
  }

  return (
    <section>
      <h2>{objectType.pluralLabel}</h2>
      <div className="view-tabs">
        <button type="button" className={activeViewId === null ? "view-tab active" : "view-tab"} onClick={() => setActiveViewId(null)}>
          All {objectType.pluralLabel.toLowerCase()}
        </button>
        {views.map((v) => (
          <span key={v.id} className={activeViewId === v.id ? "view-tab active" : "view-tab"}>
            <button type="button" className="view-tab-label" onClick={() => setActiveViewId(v.id)}>
              {v.name}
            </button>
            <button type="button" className="view-tab-remove" aria-label={`Delete view ${v.name}`} onClick={() => deleteView(v.id)}>
              ×
            </button>
          </span>
        ))}
        <button type="button" className="edit-columns-button" onClick={() => openViewEditor()}>
          + New view
        </button>
        <button type="button" className="edit-columns-button" onClick={() => setColumnEditorOpen((prev) => !prev)}>
          Edit columns
        </button>
      </div>
      {columnEditorOpen && (
        <ColumnEditor
          properties={objectType.properties}
          visibleColumns={visibleColumns}
          onChange={setVisibleColumns}
          onApply={applyColumns}
          onResetAll={resetColumns}
          onClose={() => setColumnEditorOpen(false)}
        />
      )}
      {viewEditorOpen && (
        <ViewEditor
          properties={objectType.properties}
          name={viewEditorName}
          onNameChange={setViewEditorName}
          columns={viewEditorColumns}
          onColumnsChange={setViewEditorColumns}
          conditions={viewEditorConditions}
          onConditionsChange={setViewEditorConditions}
          onCreate={createViewFromEditor}
          onClose={() => setViewEditorOpen(false)}
        />
      )}
      {activeViewId === null && (
        <FilterBar
          properties={objectType.properties}
          conditions={conditions}
          onChange={(next) => setConditions(next)}
          onSaveView={() => openViewEditor({ conditions, columns: visibleColumns })}
          onClear={clearFilter}
        />
      )}
      {activeViewId === null && conditions.some((c) => c.property) && (
        <button type="button" onClick={applyFilter}>
          Apply filter
        </button>
      )}
      <div className="import-export-bar">
        <button type="button" onClick={exportCsv}>
          Export CSV
        </button>
        <label className="button-like-label">
          {importing ? "Importing..." : "Import CSV"}
          <input type="file" accept=".csv,text/csv" onChange={importCsv} disabled={importing} hidden />
        </label>
        <button type="button" onClick={() => setDeletedPanelOpen((prev) => !prev)}>
          {deletedPanelOpen ? "Hide recently deleted" : "Recently deleted"}
        </button>
      </div>
      {deletedPanelOpen && (
        <DeletedRecordsPanel objectType={objectType} onRestored={() => refresh(0)} />
      )}
      {importSummary && (
        <div className="import-summary">
          <p>
            Imported {importSummary.created} {objectType.pluralLabel.toLowerCase()}
            {importSummary.failed.length > 0 && `, ${importSummary.failed.length} row(s) failed`}.
          </p>
          {importSummary.failed.length > 0 && (
            <ul className="property-list">
              {importSummary.failed.map((f) => (
                <li key={f.row} className="error">
                  Row {f.row}: {f.error}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <form className="inline-form" onSubmit={createRecord}>
        {objectType.properties.map((p) => (
          <span key={p.id}>
            <PropertyInput
              property={p}
              value={newValues[p.name] ?? ""}
              onChange={(v) => setNewValues((prev) => ({ ...prev, [p.name]: v }))}
              users={users}
            />
            <DuplicateWarning objectTypeName={objectType.name} property={p} value={newValues[p.name] ?? ""} />
          </span>
        ))}
        <VisibilityPicker teams={teams} value={newVisibleTeamId} onChange={setNewVisibleTeamId} />
        <button type="submit">Add {objectType.label.toLowerCase()}</button>
      </form>
      {error && <p className="error">{error}</p>}
      {selectedIds.size > 0 && (
        <BulkActionBar
          objectType={objectType}
          users={users}
          selectedCount={selectedIds.size}
          lists={views}
          sequences={sequences}
          action={bulkAction}
          onActionChange={setBulkAction}
          propertyName={bulkPropertyName}
          onPropertyNameChange={setBulkPropertyName}
          propertyValue={bulkPropertyValue}
          onPropertyValueChange={setBulkPropertyValue}
          listId={bulkListId}
          onListIdChange={setBulkListId}
          sequenceId={bulkSequenceId}
          onSequenceIdChange={setBulkSequenceId}
          running={bulkRunning}
          resultSummary={bulkResultSummary}
          onApply={applyBulkAction}
          onClear={() => {
            setSelectedIds(new Set());
            setBulkResultSummary(null);
          }}
        />
      )}
      <table>
        <thead>
          <tr>
            <th>
              <input
                type="checkbox"
                aria-label="Select all"
                checked={sortedRecords.length > 0 && sortedRecords.every((r) => selectedIds.has(r.id))}
                onChange={(e) => toggleSelectAll(e.target.checked)}
              />
            </th>
            {columnProps.map((p) => (
              <th key={p.id} className="sortable-header" onClick={() => toggleSort(p.name)}>
                {p.label}
                {sort?.property === p.name && <span className="sort-caret">{sort.dir === "asc" ? " ▲" : " ▼"}</span>}
              </th>
            ))}
            <th>Created</th>
          </tr>
        </thead>
        <tbody>
          {sortedRecords.map((r) => (
            <tr key={r.id} className="clickable-row" onClick={() => navigate(`/objects/${objectType.name}/${r.id}`)}>
              <td onClick={(e) => e.stopPropagation()}>
                <input
                  type="checkbox"
                  aria-label={`Select ${r.primaryLabel ?? r.id}`}
                  checked={selectedIds.has(r.id)}
                  onChange={(e) => toggleSelected(r.id, e.target.checked)}
                />
              </td>
              {columnProps.map((p) => (
                <td key={p.id}>{displayValue(p, r.properties[p.name], users)}</td>
              ))}
              <td>{new Date(r.createdAt).toLocaleString()}</td>
            </tr>
          ))}
          {sortedRecords.length === 0 && (
            <tr>
              <td colSpan={columnProps.length + 2}>
                <div className="empty-state">
                  <span className="empty-state-icon" aria-hidden="true">
                    {"\u{1F4ED}"}
                  </span>
                  No {objectType.pluralLabel.toLowerCase()} yet - add one above to get started.
                </div>
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {hasMore && (
        <button type="button" onClick={() => refresh(records.length)}>
          Load more
        </button>
      )}
    </section>
  );
}

/** Same relative-time convention as Home.tsx's timeAgo - duplicated rather
 * than extracted into a shared util, since it's a single six-line function
 * and this codebase has no existing shared-utils module to put it in. */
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

function formatHistoryValue(property: PropertyDefinitionDto, value: unknown): string {
  if (value === null || value === undefined || value === "") return "(empty)";
  if (property.fieldType === "BOOLEAN") return value === true || value === "true" ? "Yes" : "No";
  return String(value);
}

/**
 * Per-property change history (added 2026-12-04, see
 * docs/ARCHITECTURE.md -> "Property change history") - fetched only once
 * expanded, not eagerly for every property on page load. Built from the
 * existing AuditLog trail; see propertyHistoryService.ts.
 */
function PropertyHistoryDisclosure({
  objectTypeName,
  recordId,
  property,
}: {
  objectTypeName: string;
  recordId: string;
  property: PropertyDefinitionDto;
}) {
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<PropertyHistoryDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (next && !history) {
      try {
        setHistory(await api.getPropertyHistory(objectTypeName, recordId, property.name));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load history");
      }
    }
  }

  return (
    <div className="property-history">
      <button type="button" className="property-history-toggle" onClick={toggle}>
        History
      </button>
      {open && (
        <div className="property-history-panel">
          {error && <p className="error">{error}</p>}
          {!error && !history && <p className="nova-hint">Loading...</p>}
          {history && history.changes.length === 0 && <p className="nova-hint">No changes yet.</p>}
          {history && history.changes.length > 0 && (
            <ul className="property-history-list">
              {history.changes.map((c, i) => (
                <li key={i}>
                  {formatHistoryValue(property, c.value)} &mdash; {c.actorLabel} &mdash; {timeAgo(c.changedAt)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function PropertyField({
  objectTypeName,
  recordId,
  property,
  value,
  onChange,
  users,
}: {
  objectTypeName: string;
  recordId: string;
  property: PropertyDefinitionDto;
  value: string;
  onChange: (value: string) => void;
  users: UserDto[];
}) {
  return (
    <label className="record-detail-field">
      <span>{property.label}</span>
      <PropertyInput property={property} value={value} onChange={onChange} users={users} />
      <DuplicateWarning objectTypeName={objectTypeName} property={property} value={value} excludeRecordId={recordId} />
      <PropertyHistoryDisclosure objectTypeName={objectTypeName} recordId={recordId} property={property} />
    </label>
  );
}

function RecordDetail({
  objectType,
  recordId,
  onBack,
}: {
  objectType: ObjectTypeDto;
  recordId: string;
  onBack: () => void;
}) {
  const users = useUsersIfNeeded(objectType);
  const teams = useTeams();
  const [record, setRecord] = useState<CrmRecordDto | null>(null);
  const [associations, setAssociations] = useState<AssociationDto[]>([]);
  const [edited, setEdited] = useState<Record<string, string>>({});
  const [visibleTeamId, setVisibleTeamId] = useState("");
  // Separate from actionError: a load failure means there's nothing to show
  // at all, so it replaces the whole view - a save/associate failure
  // shouldn't blank out a record the user can already see and is actively
  // editing.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [timelineRefreshKey, setTimelineRefreshKey] = useState(0);

  async function load() {
    try {
      const [rec, assoc] = await Promise.all([
        api.getRecord(objectType.name, recordId),
        api.listAssociations(objectType.name, recordId),
      ]);
      setRecord(rec);
      setAssociations(assoc);
      setEdited(Object.fromEntries(objectType.properties.map((p) => [p.name, String(rec.properties[p.name] ?? "")])));
      setVisibleTeamId(rec.visibleTeamId ?? "");
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Failed to load record");
    }
  }

  useEffect(() => {
    load();
    setActionError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [objectType.id, recordId]);

  async function save(e: FormEvent) {
    e.preventDefault();
    try {
      await api.updateRecord(objectType.name, recordId, coerceProperties(objectType.properties, edited), visibleTeamId || null);
      setActionError(null);
      await load();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to save record");
    }
  }

  async function remove() {
    if (!window.confirm(`Delete this ${objectType.label.toLowerCase()}? This can't be undone.`)) return;
    try {
      await api.deleteRecord(objectType.name, recordId);
      onBack();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to delete record");
    }
  }

  // HubSpot-style "Key properties" + grouped "All properties" layout
  // (added 2026-12-04, see PropertyDefinition.group/isPinned in
  // schema.prisma) - purely a reorganization of the same fields/form,
  // driven entirely by each property's own group/isPinned metadata, so it
  // works identically for every object type with no special-casing here.
  const pinnedProperties = useMemo(() => objectType.properties.filter((p) => p.isPinned), [objectType.properties]);
  const groupedProperties = useMemo(() => {
    const groups = new Map<string, PropertyDefinitionDto[]>();
    for (const p of objectType.properties) {
      if (p.isPinned) continue;
      const groupName = p.group ?? "Other";
      const list = groups.get(groupName);
      if (list) list.push(p);
      else groups.set(groupName, [p]);
    }
    return [...groups.entries()];
  }, [objectType.properties]);

  // "Hide empty fields" toggle (added 2026-12-15, see docs/ARCHITECTURE.md
  // -> "Hide empty fields toggle on the record properties panel") - a real
  // HubSpot community complaint: no clean way to hide blank properties from
  // the record view short of manually removing them from the layout one by
  // one. Per-user, per-object-type (localStorage, not a server round trip -
  // this is cosmetic preference, not shared data), and only applied to the
  // grouped "All properties" accordion - key/pinned properties stay visible
  // even when empty, since those are the curated fields a rep is expected
  // to notice and fill in, not clutter to hide.
  const [hideEmptyProperties, setHideEmptyProperties] = useState(false);
  useEffect(() => {
    setHideEmptyProperties(localStorage.getItem(`nova.hideEmptyProperties.${objectType.name}`) === "true");
  }, [objectType.name]);
  function toggleHideEmptyProperties() {
    setHideEmptyProperties((prev) => {
      const next = !prev;
      localStorage.setItem(`nova.hideEmptyProperties.${objectType.name}`, String(next));
      return next;
    });
  }
  const visibleGroupedProperties = useMemo(() => {
    if (!hideEmptyProperties) return groupedProperties;
    return groupedProperties
      .map(([groupName, props]) => [groupName, props.filter((p) => (edited[p.name] ?? "") !== "")] as const)
      .filter(([, props]) => props.length > 0);
  }, [groupedProperties, hideEmptyProperties, edited]);

  if (loadError) return <p className="error">{loadError}</p>;
  if (!record) return <p>Loading...</p>;

  return (
    <section>
      <button type="button" onClick={onBack}>
        &larr; Back to {objectType.pluralLabel}
      </button>
      <h2>{record.primaryLabel ?? objectType.label}</h2>
      <SlaCountdown objectType={objectType.name} recordId={recordId} />
      {actionError && <p className="error">{actionError}</p>}

      {/* HubSpot-style two-column record page (added 2026-12-08): the main
          column (properties/composers/timeline) stays a single flow, and a
          right-hand sidebar of per-associated-type cards replaces the old
          flat association list - see RecordSidebar.tsx and
          docs/ARCHITECTURE.md -> "Record detail sidebar". */}
      <div className="record-detail-layout">
        <div className="record-detail-main">
          <form className="record-detail-form" onSubmit={save}>
            {pinnedProperties.length > 0 && (
              <section className="record-detail-key-panel">
                <h3>Key properties</h3>
                <div className="record-detail-key-grid">
                  {pinnedProperties.map((p) => (
                    <PropertyField
                      key={p.id}
                      objectTypeName={objectType.name}
                      recordId={recordId}
                      property={p}
                      value={edited[p.name] ?? ""}
                      onChange={(v) => setEdited((prev) => ({ ...prev, [p.name]: v }))}
                      users={users}
                    />
                  ))}
                </div>
              </section>
            )}

            <details className="record-detail-all-properties" open={pinnedProperties.length === 0}>
              <summary>All properties</summary>
              <label className="record-detail-hide-empty-toggle">
                <input type="checkbox" checked={hideEmptyProperties} onChange={toggleHideEmptyProperties} />
                Hide empty fields
              </label>
              {visibleGroupedProperties.map(([groupName, props]) => (
                <div className="record-detail-group" key={groupName}>
                  <h4>{groupName}</h4>
                  <div className="record-detail-group-grid">
                    {props.map((p) => (
                      <PropertyField
                        key={p.id}
                        objectTypeName={objectType.name}
                        recordId={recordId}
                        property={p}
                        value={edited[p.name] ?? ""}
                        onChange={(v) => setEdited((prev) => ({ ...prev, [p.name]: v }))}
                        users={users}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </details>

            <VisibilityPicker teams={teams} value={visibleTeamId} onChange={setVisibleTeamId} />
            <button type="submit">Save</button>
            <button type="button" className="danger-button" onClick={remove}>
              Delete
            </button>
          </form>

          <PlaybookPanel
            objectType={objectType}
            record={record}
            onFieldsSaved={() => {
              load();
              setTimelineRefreshKey((k) => k + 1);
            }}
          />

          <SmsThread
            objectType={objectType.name}
            recordId={recordId}
            defaultToNumber={typeof record?.properties.phone === "string" ? record.properties.phone : ""}
            onSent={() => setTimelineRefreshKey((k) => k + 1)}
          />

          <EmailComposer
            objectType={objectType.name}
            recordId={recordId}
            defaultToAddress={typeof record?.properties.email === "string" ? record.properties.email : ""}
            onSent={() => setTimelineRefreshKey((k) => k + 1)}
          />

          <EngagementComposer
            objectType={objectType.name}
            recordId={recordId}
            onLogged={() => {
              load();
              setTimelineRefreshKey((k) => k + 1);
            }}
          />
          <CampaignAssets objectType={objectType.name} recordId={recordId} />
          <CompanyHierarchy objectType={objectType.name} recordId={recordId} />
          <DealLineItems
            objectType={objectType.name}
            recordId={recordId}
            dealCurrency={typeof record.properties.currency === "string" ? record.properties.currency : null}
          />
          <DealSplits
            objectType={objectType.name}
            recordId={recordId}
            dealAmount={Number(record.properties.amount) || 0}
            dealCurrency={typeof record.properties.currency === "string" ? record.properties.currency : null}
          />
          <RecordTimeline objectType={objectType.name} recordId={recordId} refreshKey={timelineRefreshKey} />
        </div>

        <RecordSidebar objectType={objectType} recordId={recordId} associations={associations} onAssociationsChanged={load} />
      </div>
    </section>
  );
}
