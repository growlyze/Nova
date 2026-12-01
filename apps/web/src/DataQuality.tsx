import { useEffect, useState } from "react";
import { api, type DuplicateGroupDto } from "./api.js";
import { useObjectTypes } from "./objectTypesContext.js";

export function DataQuality() {
  const { objectTypes } = useObjectTypes();
  const [objectTypeName, setObjectTypeName] = useState("");
  const [propertyName, setPropertyName] = useState("");
  const [groups, setGroups] = useState<DuplicateGroupDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const currentProperties = objectTypes.find((t) => t.name === objectTypeName)?.properties ?? [];

  async function scan() {
    if (!objectTypeName || !propertyName) return;
    setError(null);
    setNotice(null);
    try {
      setGroups(await api.findDuplicateRecords(objectTypeName, propertyName));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to scan for duplicates");
    }
  }

  useEffect(() => {
    setGroups([]);
  }, [objectTypeName, propertyName]);

  async function merge(primaryId: string, duplicateId: string) {
    setError(null);
    setNotice(null);
    try {
      await api.mergeRecords(objectTypeName, primaryId, duplicateId);
      setNotice("Merged.");
      await scan();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to merge");
    }
  }

  return (
    <section>
      <h2>Data quality</h2>
      <p>
        Scan one object type for records that share the same (trimmed, case-insensitive) value for one property.
        Merging fills gaps in the record you keep from the one you remove - it never overwrites a value the kept
        record already has - and re-points associations instead of losing them. This can't be undone.
      </p>

      <div className="inline-form">
        <select
          value={objectTypeName}
          onChange={(e) => {
            setObjectTypeName(e.target.value);
            setPropertyName("");
          }}
        >
          <option value="">Object type...</option>
          {objectTypes.map((t) => (
            <option key={t.id} value={t.name}>
              {t.label}
            </option>
          ))}
        </select>
        <select value={propertyName} onChange={(e) => setPropertyName(e.target.value)} disabled={!objectTypeName}>
          <option value="">Property...</option>
          {currentProperties.map((p) => (
            <option key={p.id} value={p.name}>
              {p.label}
            </option>
          ))}
        </select>
        <button type="button" onClick={scan} disabled={!objectTypeName || !propertyName}>
          Scan for duplicates
        </button>
      </div>
      {notice && <p>{notice}</p>}
      {error && <p className="error">{error}</p>}

      {groups.map((g) => (
        <DuplicateGroup key={g.value} group={g} onMerge={merge} />
      ))}
      {groups.length === 0 && propertyName && <p>No duplicates found (or scan hasn't run yet).</p>}
    </section>
  );
}

function DuplicateGroup({
  group,
  onMerge,
}: {
  group: DuplicateGroupDto;
  onMerge: (primaryId: string, duplicateId: string) => void;
}) {
  const [primaryId, setPrimaryId] = useState(group.records[0].id);

  return (
    <div className="object-type-card">
      <strong>"{group.value}"</strong> &middot; {group.records.length} records
      <table>
        <thead>
          <tr>
            <th>Keep as primary</th>
            <th>Record</th>
            <th>Created</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {group.records.map((r) => (
            <tr key={r.id}>
              <td>
                <input type="radio" checked={primaryId === r.id} onChange={() => setPrimaryId(r.id)} />
              </td>
              <td>{r.primaryLabel ?? r.id}</td>
              <td>{new Date(r.createdAt).toLocaleString()}</td>
              <td>
                {r.id !== primaryId && (
                  <button type="button" onClick={() => onMerge(primaryId, r.id)}>
                    Merge into primary
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
