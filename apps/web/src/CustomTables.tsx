import { Fragment, useEffect, useState, type FormEvent } from "react";
import { api, type CustomTableColumn, type CustomTableDto, type CustomTableRowDto } from "./api.js";
import { useSession } from "./session.js";

export function CustomTables() {
  const { me } = useSession();
  const [tables, setTables] = useState<CustomTableDto[]>([]);
  const [label, setLabel] = useState("");
  const [columns, setColumns] = useState<CustomTableColumn[]>([{ name: "", label: "" }]);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  function refresh() {
    api.listCustomTables().then(setTables).catch((err) => setError(err instanceof Error ? err.message : "Failed to load"));
  }
  useEffect(refresh, []);

  function updateColumn(index: number, patch: Partial<CustomTableColumn>) {
    setColumns((rows) => rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const realColumns = columns
        .filter((c) => c.label)
        .map((c) => ({ label: c.label, name: c.name || c.label.toLowerCase().replace(/[^a-z0-9]+/g, "_") }));
      if (realColumns.length === 0) {
        setError("Add at least one column.");
        return;
      }
      await api.createCustomTable({ label, columns: realColumns });
      setLabel("");
      setColumns([{ name: "", label: "" }]);
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create table");
    }
  }

  async function remove(tableId: string) {
    if (!window.confirm("Delete this table and all its rows? This can't be undone.")) return;
    await api.deleteCustomTable(tableId);
    if (expandedId === tableId) setExpandedId(null);
    refresh();
  }

  return (
    <section>
      <h2>Custom tables</h2>
      <p className="nova-hint">
        A HubDB-equivalent: structured data you define once (a pricing table, an FAQ list, a team directory) and pull into
        a page or your own site - as JSON or as a ready-made embeddable table.
      </p>
      {error && <p className="error">{error}</p>}

      <h3>New table</h3>
      <form onSubmit={create} className="inline-form" style={{ flexWrap: "wrap" }}>
        <input placeholder="Table name (e.g. Pricing plans)" value={label} onChange={(e) => setLabel(e.target.value)} required />
        {columns.map((c, i) => (
          <input
            key={i}
            placeholder={`Column ${i + 1} (e.g. Plan name)`}
            value={c.label}
            onChange={(e) => updateColumn(i, { label: e.target.value })}
          />
        ))}
        <button type="button" onClick={() => setColumns((rows) => [...rows, { name: "", label: "" }])}>
          + Column
        </button>
        <button type="submit">Create table</button>
      </form>

      <h3>Your tables</h3>
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Columns</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {tables.map((t) => (
            <Fragment key={t.id}>
              <tr className="clickable-row" onClick={() => setExpandedId(expandedId === t.id ? null : t.id)}>
                <td>{t.label}</td>
                <td>{t.columns.map((c) => c.label).join(", ")}</td>
                <td>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      remove(t.id);
                    }}
                  >
                    Delete
                  </button>
                </td>
              </tr>
              {expandedId === t.id && (
                <tr>
                  <td colSpan={3}>
                    <CustomTableDetail table={t} tenantSlug={me.tenantSlug} />
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
          {tables.length === 0 && (
            <tr>
              <td colSpan={3}>No custom tables yet.</td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}

function CustomTableDetail({ table, tenantSlug }: { table: CustomTableDto; tenantSlug: string }) {
  const [rows, setRows] = useState<CustomTableRowDto[]>([]);
  const [newValues, setNewValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  function refresh() {
    api.listCustomTableRows(table.id).then(setRows).catch((err) => setError(err instanceof Error ? err.message : "Failed to load rows"));
  }
  useEffect(refresh, [table.id]);

  async function addRow(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.addCustomTableRow(table.id, newValues);
      setNewValues({});
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add row");
    }
  }

  async function removeRow(rowId: string) {
    await api.deleteCustomTableRow(table.id, rowId);
    refresh();
  }

  const jsonUrl = `${window.location.origin}/public/tables/${tenantSlug}/${table.name}`;
  const embedUrl = `${window.location.origin}/public/tables/${tenantSlug}/${table.name}/embed`;

  return (
    <div className="workflow-detail">
      {error && <p className="error">{error}</p>}
      <table>
        <thead>
          <tr>
            {table.columns.map((c) => (
              <th key={c.name}>{c.label}</th>
            ))}
            <th></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              {table.columns.map((c) => (
                <td key={c.name}>{String(r.data[c.name] ?? "")}</td>
              ))}
              <td>
                <button type="button" onClick={() => removeRow(r.id)}>
                  Delete
                </button>
              </td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={table.columns.length + 1}>No rows yet.</td>
            </tr>
          )}
        </tbody>
      </table>

      <form onSubmit={addRow} className="inline-form" style={{ flexWrap: "wrap", marginTop: "0.75rem" }}>
        {table.columns.map((c) => (
          <input
            key={c.name}
            placeholder={c.label}
            value={newValues[c.name] ?? ""}
            onChange={(e) => setNewValues((prev) => ({ ...prev, [c.name]: e.target.value }))}
          />
        ))}
        <button type="submit">Add row</button>
      </form>

      <label>
        JSON API
        <textarea readOnly rows={1} className="embed-snippet" value={jsonUrl} onClick={(e) => (e.target as HTMLTextAreaElement).select()} />
      </label>
      <label>
        Embed snippet
        <textarea
          readOnly
          rows={2}
          className="embed-snippet"
          value={`<iframe src="${embedUrl}" width="100%" height="320" frameborder="0"></iframe>`}
          onClick={(e) => (e.target as HTMLTextAreaElement).select()}
        />
      </label>
    </div>
  );
}
