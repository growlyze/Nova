import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api, type AssociationDefinitionDto, type AssociationDto, type CrmRecordDto, type ObjectTypeDto } from "./api.js";
import { useObjectTypes } from "./objectTypesContext.js";

const MAX_VISIBLE_PER_CARD = 5;

type OtherRecord = CrmRecordDto & { objectTypeId: string };

/**
 * HubSpot-style right-hand sidebar of per-associated-type cards (added
 * 2026-12-08, replacing RecordDetail's old flat `.association-list` - see
 * docs/ARCHITECTURE.md -> "Record detail sidebar"). Grouping associations
 * by the OTHER record's object type is data-driven (same direction logic
 * the old flat list already used), not per-object-type branching - this
 * works identically for every object type, including ones a tenant
 * creates later from Settings.
 */
function SidebarCustomizer({
  allTypes,
  shownTypeNames,
  onChange,
  onApply,
  onClose,
}: {
  allTypes: ObjectTypeDto[];
  shownTypeNames: string[];
  onChange: (next: string[]) => void;
  onApply: () => void;
  onClose: () => void;
}) {
  function toggle(name: string, checked: boolean) {
    if (checked) onChange([...shownTypeNames, name]);
    else onChange(shownTypeNames.filter((n) => n !== name));
  }

  function move(name: string, direction: -1 | 1) {
    const index = shownTypeNames.indexOf(name);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= shownTypeNames.length) return;
    const next = [...shownTypeNames];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  }

  return (
    <div className="column-editor sidebar-card-customizer">
      <ul className="column-editor-list">
        {allTypes.map((t) => {
          const checked = shownTypeNames.includes(t.name);
          const index = shownTypeNames.indexOf(t.name);
          return (
            <li key={t.id} className="column-editor-row">
              <label>
                <input type="checkbox" checked={checked} onChange={(e) => toggle(t.name, e.target.checked)} />
                {t.pluralLabel}
              </label>
              {checked && (
                <span className="column-editor-reorder">
                  <button type="button" disabled={index === 0} onClick={() => move(t.name, -1)} aria-label={`Move ${t.pluralLabel} up`}>
                    ▲
                  </button>
                  <button
                    type="button"
                    disabled={index === shownTypeNames.length - 1}
                    onClick={() => move(t.name, 1)}
                    aria-label={`Move ${t.pluralLabel} down`}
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

/** One card ("Deals (3)") - up to 5 linked records, a "View all" toggle
 * (no extra fetch, everything's already in `associations`), and its own
 * scoped "+ Add" form (no need to re-pick the type, it's already known). */
function SidebarCard({
  objectType,
  currentObjectType,
  recordId,
  items,
  onAdded,
}: {
  objectType: ObjectTypeDto;
  currentObjectType: ObjectTypeDto;
  recordId: string;
  items: { association: AssociationDto; other: OtherRecord }[];
  onAdded: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<CrmRecordDto[]>([]);
  const [searching, setSearching] = useState(false);
  const [pickedId, setPickedId] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [definitions, setDefinitions] = useState<AssociationDefinitionDto[]>([]);
  const [useCustomLabel, setUseCustomLabel] = useState(false);

  function openAdd() {
    setAdding(true);
    setError(null);
    // Primary company / structured association labels (added 2026-12-11) -
    // if an admin has pre-defined any labels for this exact object-type
    // pair, offer them as a picklist instead of a free-text box; a pair
    // with no definitions yet keeps the original free-text behavior.
    api
      .listAssociationDefinitions({ fromObjectType: currentObjectType.name, toObjectType: objectType.name })
      .then((defs) => {
        setDefinitions(defs);
        setUseCustomLabel(defs.length === 0);
      })
      .catch(() => {
        setDefinitions([]);
        setUseCustomLabel(true);
      });
  }

  // Record-association type-ahead search (added 2026-12-09, see
  // docs/ARCHITECTURE.md -> "Record-association type-ahead search") -
  // replaces loading every record of a type into one giant <select>
  // (unusable once a tenant has more than a handful) with a debounced
  // server-side primaryLabel search, same "wait for the user to pause
  // typing" pattern as every other search box in this app.
  useEffect(() => {
    if (!adding || pickedId) return;
    if (!query.trim()) {
      setOptions([]);
      return;
    }
    setSearching(true);
    const handle = setTimeout(() => {
      api
        .listRecords(objectType.name, { search: query.trim(), take: 10 })
        .then(setOptions)
        .catch(() => setOptions([]))
        .finally(() => setSearching(false));
    }, 300);
    return () => clearTimeout(handle);
  }, [adding, query, pickedId, objectType.name]);

  function pickOption(record: CrmRecordDto) {
    setPickedId(record.id);
    setQuery(record.primaryLabel ?? record.id);
    setOptions([]);
  }

  function changeQuery(value: string) {
    setQuery(value);
    if (pickedId) setPickedId("");
  }

  async function submitAdd(e: FormEvent) {
    e.preventDefault();
    if (!pickedId || !label) return;
    try {
      // Same fromRecordId/toRecordId direction as RecordDetail's old global
      // associate() - this record is always "from", the picked record "to".
      await api.createAssociation({
        fromRecordId: recordId,
        toRecordId: pickedId,
        fromObjectType: currentObjectType.name,
        toObjectType: objectType.name,
        label,
      });
      setPickedId("");
      setQuery("");
      setLabel("");
      setAdding(false);
      setError(null);
      onAdded();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create association");
    }
  }

  async function markPrimary(associationId: string) {
    try {
      await api.setAssociationPrimary(associationId, true);
      onAdded();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to set primary");
    }
  }

  const visible = expanded ? items : items.slice(0, MAX_VISIBLE_PER_CARD);

  return (
    <div className="sidebar-card">
      <div className="sidebar-card-header">
        <h4>
          {objectType.pluralLabel} ({items.length})
        </h4>
        <button type="button" onClick={() => (adding ? setAdding(false) : openAdd())}>
          {adding ? "Cancel" : "+ Add"}
        </button>
      </div>

      {error && <p className="error">{error}</p>}

      <ul className="sidebar-card-list">
        {visible.map(({ association, other }) => (
          <li key={association.id} className="sidebar-card-row">
            <Link to={`/objects/${objectType.name}/${other.id}`}>{other.primaryLabel ?? other.id}</Link>
            <span className="sidebar-card-row-meta">
              <span className="association-label">{association.label}</span>
              {/* Primary company / structured association labels (added
                  2026-12-11) - only meaningful once there's more than one,
                  but always shown so it's clear which one already is. */}
              {association.isPrimary ? (
                <span className="association-primary-badge" title="Primary">
                  &#9733; Primary
                </span>
              ) : (
                items.length > 1 && (
                  <button type="button" className="association-primary-button" onClick={() => markPrimary(association.id)}>
                    Make primary
                  </button>
                )
              )}
            </span>
          </li>
        ))}
        {items.length === 0 && <li className="sidebar-card-empty">No {objectType.pluralLabel.toLowerCase()} yet.</li>}
      </ul>

      {items.length > MAX_VISIBLE_PER_CARD && (
        <button type="button" className="sidebar-card-viewall" onClick={() => setExpanded((v) => !v)}>
          {expanded ? "Show fewer" : `View all ${items.length}`}
        </button>
      )}

      {adding && (
        <form className="sidebar-card-add-form" onSubmit={submitAdd}>
          <div className="sidebar-card-typeahead">
            <input
              placeholder={`Search ${objectType.pluralLabel.toLowerCase()}...`}
              value={query}
              onChange={(e) => changeQuery(e.target.value)}
              autoComplete="off"
            />
            {!pickedId && query.trim() && (
              <ul className="sidebar-card-typeahead-results">
                {searching && <li className="nova-hint">Searching...</li>}
                {!searching && options.length === 0 && <li className="nova-hint">No matches.</li>}
                {!searching &&
                  options.map((r) => (
                    <li key={r.id}>
                      <button type="button" onClick={() => pickOption(r)}>
                        {r.primaryLabel ?? r.id}
                      </button>
                    </li>
                  ))}
              </ul>
            )}
          </div>
          {!useCustomLabel && definitions.length > 0 ? (
            <>
              <select value={label} onChange={(e) => setLabel(e.target.value)}>
                <option value="">label...</option>
                {definitions.map((d) => (
                  <option key={d.id} value={d.label}>
                    {d.label}
                  </option>
                ))}
              </select>
              <button type="button" className="link-button" onClick={() => setUseCustomLabel(true)}>
                + New label
              </button>
            </>
          ) : (
            <input placeholder="label (e.g. employer)" value={label} onChange={(e) => setLabel(e.target.value)} />
          )}
          <button type="submit" disabled={!pickedId || !label}>
            Associate
          </button>
        </form>
      )}
    </div>
  );
}

export function RecordSidebar({
  objectType,
  recordId,
  associations,
  onAssociationsChanged,
}: {
  objectType: ObjectTypeDto;
  recordId: string;
  associations: AssociationDto[];
  onAssociationsChanged: () => void;
}) {
  const { objectTypes, getById } = useObjectTypes();
  const [preference, setPreference] = useState<{ cardOrder: string[] | null; hiddenCards: string[] }>({
    cardOrder: null,
    hiddenCards: [],
  });
  const [customizing, setCustomizing] = useState(false);
  const [draftShown, setDraftShown] = useState<string[]>([]);

  useEffect(() => {
    api
      .getRecordSidebarPreference(objectType.name)
      .then(setPreference)
      .catch(() => setPreference({ cardOrder: null, hiddenCards: [] }));
    setCustomizing(false);
  }, [objectType.name]);

  const otherTypes = useMemo(() => objectTypes.filter((t) => t.id !== objectType.id), [objectTypes, objectType.id]);

  // Group associations by the OTHER record's object type - same
  // `a.fromRecordId === recordId ? a.toRecord : a.fromRecord` direction
  // logic the old flat association list used.
  const groups = useMemo(() => {
    const byTypeName = new Map<string, { association: AssociationDto; other: OtherRecord }[]>();
    for (const a of associations) {
      const other = a.fromRecordId === recordId ? a.toRecord : a.fromRecord;
      const otherType = getById(other.objectTypeId);
      if (!otherType) continue;
      const list = byTypeName.get(otherType.name);
      if (list) list.push({ association: a, other });
      else byTypeName.set(otherType.name, [{ association: a, other }]);
    }
    return byTypeName;
  }, [associations, recordId, getById]);

  // The card list/order: saved cardOrder (minus hiddenCards), plus any
  // brand-new association type the user has never explicitly seen before
  // (not in cardOrder OR hiddenCards) appended alphabetically - so a new
  // kind of association is never silently hidden. With no saved
  // preference at all, default to every type with >=1 association,
  // alphabetical by label.
  const cardOrder = useMemo(() => {
    if (preference.cardOrder === null) {
      return otherTypes
        .filter((t) => (groups.get(t.name)?.length ?? 0) > 0)
        .sort((a, b) => a.label.localeCompare(b.label))
        .map((t) => t.name);
    }
    const savedOrder = preference.cardOrder;
    const hidden = new Set(preference.hiddenCards);
    const known = new Set([...savedOrder, ...preference.hiddenCards]);
    const base = savedOrder.filter((name) => !hidden.has(name));
    const newcomers = otherTypes
      .filter((t) => !known.has(t.name) && (groups.get(t.name)?.length ?? 0) > 0)
      .sort((a, b) => a.label.localeCompare(b.label))
      .map((t) => t.name);
    return [...base, ...newcomers];
  }, [preference, otherTypes, groups]);

  function openCustomizer() {
    const hidden = new Set(preference.hiddenCards);
    setDraftShown(cardOrder.filter((name) => !hidden.has(name)));
    setCustomizing(true);
  }

  async function applyCustomization() {
    const hiddenCards = otherTypes.map((t) => t.name).filter((name) => !draftShown.includes(name));
    try {
      const saved = await api.setRecordSidebarPreference(objectType.name, { cardOrder: draftShown, hiddenCards });
      setPreference(saved);
      setCustomizing(false);
    } catch {
      // Leave the panel open so the user can retry - same "don't blank the
      // page over a save failure" precedent as RecordDetail's actionError.
    }
  }

  return (
    <aside className="record-detail-sidebar">
      {!customizing && (
        <div className="sidebar-header">
          <button type="button" onClick={openCustomizer}>
            Customize sidebar
          </button>
        </div>
      )}

      {customizing && (
        <SidebarCustomizer
          allTypes={otherTypes}
          shownTypeNames={draftShown}
          onChange={setDraftShown}
          onApply={applyCustomization}
          onClose={() => setCustomizing(false)}
        />
      )}

      {cardOrder.map((name) => {
        const type = otherTypes.find((t) => t.name === name);
        if (!type) return null;
        return (
          <SidebarCard
            key={type.id}
            objectType={type}
            currentObjectType={objectType}
            recordId={recordId}
            items={groups.get(type.name) ?? []}
            onAdded={onAssociationsChanged}
          />
        );
      })}
    </aside>
  );
}
