import { useEffect, useState } from "react";
import { api, type DuplicateGroupDto } from "./api.js";
import { useObjectTypes } from "./objectTypesContext.js";

interface AutoScanResult {
  objectTypeName: string;
  objectTypeLabel: string;
  propertyName: string;
  propertyLabel: string;
  groupCount: number;
}

export function DataQuality() {
  const { objectTypes } = useObjectTypes();
  const [objectTypeName, setObjectTypeName] = useState("");
  const [propertyName, setPropertyName] = useState("");
  const [groups, setGroups] = useState<DuplicateGroupDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Proactive duplicate surfacing (added 2026-12-07): previously this page
  // only ever showed duplicates after a user manually picked an object
  // type + property and clicked "Scan for duplicates" - nothing surfaced a
  // count on load. This runs findPotentialDuplicates (via the same
  // findDuplicateRecords endpoint the manual scan below uses) eagerly, for
  // every `isUnique` property of every object type - isUnique is the one
  // generic, already-tenant-configured signal that a property is *supposed*
  // to be one-per-record, so "duplicates on it" is meaningful without any
  // per-object-type branching (a brand-new tenant with no isUnique
  // properties beyond the seeded defaults still gets contact.email,
  // company.domain, and product.sku covered for free).
  const [autoScanResults, setAutoScanResults] = useState<AutoScanResult[] | null>(null);

  useEffect(() => {
    if (objectTypes.length === 0) return;
    let cancelled = false;
    const targets = objectTypes.flatMap((t) => t.properties.filter((p) => p.isUnique).map((p) => ({ type: t, property: p })));

    Promise.all(
      targets.map(async ({ type, property }) => {
        try {
          const found = await api.findDuplicateRecords(type.name, property.name);
          return {
            objectTypeName: type.name,
            objectTypeLabel: type.label,
            propertyName: property.name,
            propertyLabel: property.label,
            groupCount: found.length,
          } satisfies AutoScanResult;
        } catch {
          return null; // one property's scan failing must never block the others
        }
      }),
    ).then((results) => {
      if (!cancelled) setAutoScanResults(results.filter((r): r is AutoScanResult => r !== null && r.groupCount > 0));
    });

    return () => {
      cancelled = true;
    };
  }, [objectTypes]);

  function reviewAutoScanResult(result: AutoScanResult) {
    setObjectTypeName(result.objectTypeName);
    setPropertyName(result.propertyName);
    setError(null);
    setNotice(null);
    api
      .findDuplicateRecords(result.objectTypeName, result.propertyName)
      .then(setGroups)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to scan for duplicates"));
  }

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

      {autoScanResults === null && <p className="nova-hint">Checking for potential duplicates...</p>}
      {autoScanResults !== null && autoScanResults.length === 0 && (
        <p className="nova-hint">No potential duplicates found on any unique property - nothing to review right now.</p>
      )}
      {autoScanResults !== null && autoScanResults.length > 0 && (
        <div className="data-quality-banner">
          <strong>
            {autoScanResults.reduce((sum, r) => sum + r.groupCount, 0)} potential duplicate group
            {autoScanResults.reduce((sum, r) => sum + r.groupCount, 0) === 1 ? "" : "s"} found automatically
          </strong>
          <ul>
            {autoScanResults.map((r) => (
              <li key={`${r.objectTypeName}.${r.propertyName}`}>
                {r.groupCount} group{r.groupCount === 1 ? "" : "s"} in {r.objectTypeLabel} by {r.propertyLabel}{" "}
                <button type="button" onClick={() => reviewAutoScanResult(r)}>
                  Review
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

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
