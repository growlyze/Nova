import { Fragment, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  api,
  LIST_OPERATORS,
  type CrmRecordDto,
  type ListDto,
  type ListFilterCondition,
  type ListOperator,
} from "./api.js";
import { useObjectTypes } from "./objectTypesContext.js";

export function Lists() {
  const { objectTypes, getByName } = useObjectTypes();
  const [lists, setLists] = useState<ListDto[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [objectTypeName, setObjectTypeName] = useState("");
  const [type, setType] = useState<"STATIC" | "DYNAMIC">("STATIC");
  const [match, setMatch] = useState<"all" | "any">("all");
  const [conditions, setConditions] = useState<ListFilterCondition[]>([{ property: "", operator: "equals", value: "" }]);

  async function refresh() {
    try {
      setLists(await api.listLists());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load lists");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  function updateCondition(index: number, patch: Partial<ListFilterCondition>) {
    setConditions((rows) => rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }

  async function createList(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const filterConfig =
        type === "DYNAMIC"
          ? { match, conditions: conditions.filter((c) => c.property) }
          : undefined;
      const created = await api.createList({ objectTypeName, name, type, filterConfig });
      setName("");
      setObjectTypeName("");
      setType("STATIC");
      setConditions([{ property: "", operator: "equals", value: "" }]);
      await refresh();
      setExpandedId(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create list");
    }
  }

  async function remove(listId: string) {
    await api.deleteList(listId);
    if (expandedId === listId) setExpandedId(null);
    refresh();
  }

  return (
    <section>
      <h2>Lists</h2>

      <h3>New list</h3>
      <form className="inline-form" onSubmit={createList}>
        <input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} required />
        <select value={objectTypeName} onChange={(e) => setObjectTypeName(e.target.value)} required>
          <option value="">Object type...</option>
          {objectTypes.map((t) => (
            <option key={t.id} value={t.name}>
              {t.label}
            </option>
          ))}
        </select>
        <select value={type} onChange={(e) => setType(e.target.value as "STATIC" | "DYNAMIC")}>
          <option value="STATIC">Static (manually curated)</option>
          <option value="DYNAMIC">Dynamic (auto-updating filter)</option>
        </select>
        {type === "DYNAMIC" && (
          <>
            <select value={match} onChange={(e) => setMatch(e.target.value as "all" | "any")}>
              <option value="all">Match ALL conditions</option>
              <option value="any">Match ANY condition</option>
            </select>
            {conditions.map((c, i) => (
              <span key={i} className="kv-row">
                <input
                  placeholder="property"
                  value={c.property}
                  onChange={(e) => updateCondition(i, { property: e.target.value })}
                />
                <select value={c.operator} onChange={(e) => updateCondition(i, { operator: e.target.value as ListOperator })}>
                  {LIST_OPERATORS.map((op) => (
                    <option key={op} value={op}>
                      {op}
                    </option>
                  ))}
                </select>
                {c.operator !== "is_empty" && c.operator !== "is_not_empty" && (
                  <input placeholder="value" value={c.value ?? ""} onChange={(e) => updateCondition(i, { value: e.target.value })} />
                )}
              </span>
            ))}
            <button type="button" onClick={() => setConditions((rows) => [...rows, { property: "", operator: "equals", value: "" }])}>
              + condition
            </button>
          </>
        )}
        <button type="submit">Create list</button>
      </form>
      {error && <p className="error">{error}</p>}

      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Object type</th>
            <th>Type</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {lists.map((l) => {
            const canPowerDial = getByName(l.objectTypeName)?.properties.some((p) => p.fieldType === "PHONE");
            return (
              <Fragment key={l.id}>
                <tr className="clickable-row" onClick={() => setExpandedId(expandedId === l.id ? null : l.id)}>
                  <td>{l.name}</td>
                  <td>{l.objectTypeLabel}</td>
                  <td>{l.type}</td>
                  <td className="settings-table-actions">
                    {canPowerDial && (
                      <Link to={`/power-dialer?listId=${l.id}`} className="link-button" onClick={(e) => e.stopPropagation()}>
                        Power dial
                      </Link>
                    )}
                    <button
                      type="button"
                      className="btn-danger-link"
                      onClick={(e) => {
                        e.stopPropagation();
                        remove(l.id);
                      }}
                    >
                      Delete
                    </button>
                  </td>
                </tr>
                {expandedId === l.id && (
                  <tr>
                    <td colSpan={4}>
                      <ListDetail list={l} />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
          {lists.length === 0 && (
            <tr>
              <td colSpan={4}>No lists yet.</td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}

function ListDetail({ list }: { list: ListDto }) {
  const { getByName } = useObjectTypes();
  const objectType = getByName(list.objectTypeName);
  const [records, setRecords] = useState<CrmRecordDto[]>([]);
  const [allRecords, setAllRecords] = useState<CrmRecordDto[]>([]);
  const [pickedRecordId, setPickedRecordId] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      setRecords(await api.getListRecords(list.id));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load list records");
    }
  }

  useEffect(() => {
    refresh();
    if (list.type === "STATIC") {
      api.listRecords(list.objectTypeName).then(setAllRecords).catch(() => setAllRecords([]));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.id]);

  async function add() {
    if (!pickedRecordId) return;
    await api.addToList(list.id, pickedRecordId);
    setPickedRecordId("");
    refresh();
  }

  async function remove(recordId: string) {
    await api.removeFromList(list.id, recordId);
    refresh();
  }

  if (!objectType) return <p>Loading...</p>;

  return (
    <div className="workflow-detail">
      {list.type === "DYNAMIC" && list.filterConfig && (
        <p>
          Matches {list.filterConfig.match === "any" ? "any" : "all"} of:{" "}
          {list.filterConfig.conditions.map((c, i) => (
            <span key={i}>
              {i > 0 && ", "}
              {c.property} {c.operator} {c.value ?? ""}
            </span>
          ))}
        </p>
      )}
      {error && <p className="error">{error}</p>}
      <table>
        <thead>
          <tr>
            {objectType.properties.map((p) => (
              <th key={p.id}>{p.label}</th>
            ))}
            {list.type === "STATIC" && <th></th>}
          </tr>
        </thead>
        <tbody>
          {records.map((r) => (
            <tr key={r.id}>
              {objectType.properties.map((p) => (
                <td key={p.id}>{String(r.properties[p.name] ?? "")}</td>
              ))}
              {list.type === "STATIC" && (
                <td>
                  <button type="button" onClick={() => remove(r.id)}>
                    Remove
                  </button>
                </td>
              )}
            </tr>
          ))}
          {records.length === 0 && (
            <tr>
              <td colSpan={objectType.properties.length + 1}>No records in this list yet.</td>
            </tr>
          )}
        </tbody>
      </table>
      {list.type === "STATIC" && (
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <select value={pickedRecordId} onChange={(e) => setPickedRecordId(e.target.value)}>
            <option value="">Pick a record to add...</option>
            {allRecords.map((r) => (
              <option key={r.id} value={r.id}>
                {r.primaryLabel ?? r.id}
              </option>
            ))}
          </select>
          <button type="submit" disabled={!pickedRecordId}>
            Add
          </button>
        </form>
      )}
    </div>
  );
}
