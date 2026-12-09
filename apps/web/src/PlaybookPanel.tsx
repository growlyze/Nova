import { useEffect, useState, type SyntheticEvent } from "react";
import { api, type CrmRecordDto, type ObjectTypeDto, type PlaybookDto } from "./api.js";
import { coerceProperties, PropertyInput, useUsersIfNeeded } from "./propertyFields.js";

/**
 * HubSpot-style Playbooks embedded directly on a record (added 2026-12-10 -
 * the earlier standalone-only version, shipped 2026-11-30, was closer to a
 * tagged script library than HubSpot's in-record guided tool: see
 * docs/ARCHITECTURE.md -> "Playbooks embedded on records"). Every matching
 * playbook (general, or scoped to this record's own object type) renders
 * as a collapsed `<details>` - expanding it logs a `playbook.used` usage
 * entry once, shows the reference body, and - when the playbook has
 * fillable fields - a mini form pre-filled from the record's current
 * values that writes straight back through the normal record-update
 * endpoint, not a separate field-value store.
 */
function PlaybookItem({
  playbook,
  objectType,
  record,
  onFieldsSaved,
}: {
  playbook: PlaybookDto;
  objectType: ObjectTypeDto;
  record: CrmRecordDto;
  onFieldsSaved: () => void;
}) {
  const users = useUsersIfNeeded(objectType);
  const fieldProperties = objectType.properties.filter((p) => playbook.fields.includes(p.name));
  const [values, setValues] = useState<Record<string, string>>({});
  const [opened, setOpened] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function handleToggle(e: SyntheticEvent<HTMLDetailsElement>) {
    if (!e.currentTarget.open || opened) return;
    setOpened(true);
    setValues(Object.fromEntries(fieldProperties.map((p) => [p.name, String(record.properties[p.name] ?? "")])));
    api.usePlaybook(playbook.id, objectType.name, record.id).catch(() => {
      // Best-effort usage tracking - a failed log shouldn't block reading the playbook.
    });
  }

  async function saveFields() {
    setSaving(true);
    setError(null);
    try {
      await api.updateRecord(objectType.name, record.id, coerceProperties(fieldProperties, values));
      setSaved(true);
      onFieldsSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save fields");
    } finally {
      setSaving(false);
    }
  }

  return (
    <details className="playbook-panel-item" onToggle={handleToggle}>
      <summary>
        {playbook.title}
        {playbook.objectTypeName ? null : <span className="nova-hint"> (general)</span>}
      </summary>
      <pre className="playbook-panel-body">{playbook.body}</pre>

      {fieldProperties.length > 0 && (
        <div className="playbook-panel-fields">
          <h4>Fill in while you talk</h4>
          {error && <p className="error">{error}</p>}
          {fieldProperties.map((p) => (
            <label key={p.id} className="record-detail-field">
              <span>{p.label}</span>
              <PropertyInput
                property={p}
                value={values[p.name] ?? ""}
                onChange={(v) => {
                  setValues((prev) => ({ ...prev, [p.name]: v }));
                  setSaved(false);
                }}
                users={users}
              />
            </label>
          ))}
          <button type="button" onClick={saveFields} disabled={saving}>
            {saving ? "Saving..." : "Save to record"}
          </button>
          {saved && <span className="nova-hint"> Saved.</span>}
        </div>
      )}
    </details>
  );
}

export function PlaybookPanel({
  objectType,
  record,
  onFieldsSaved,
}: {
  objectType: ObjectTypeDto;
  record: CrmRecordDto;
  onFieldsSaved: () => void;
}) {
  const [playbooks, setPlaybooks] = useState<PlaybookDto[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .listPlaybooks(objectType.name)
      .then(setPlaybooks)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load playbooks"));
  }, [objectType.name]);

  if (!error && playbooks.length === 0) return null;

  return (
    <section className="playbook-panel">
      <h3>Playbooks</h3>
      {error && <p className="error">{error}</p>}
      {playbooks.map((p) => (
        <PlaybookItem key={p.id} playbook={p} objectType={objectType} record={record} onFieldsSaved={onFieldsSaved} />
      ))}
    </section>
  );
}
