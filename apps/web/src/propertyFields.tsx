import { useEffect, useState } from "react";
import { api, type ObjectTypeDto, type PropertyDefinitionDto, type UserDto } from "./api.js";

/** Shared between ObjectWorkspace.tsx's own record-editing form and
 * PlaybookPanel.tsx's embedded fillable-fields mini-form - both need the
 * exact same per-fieldType input rendering/value-coercion/user-lookup
 * logic, so it lives here rather than in either one (extracted out of
 * ObjectWorkspace.tsx, which previously defined all four privately, to
 * avoid those two files importing each other). */

function inputTypeFor(fieldType: string): string {
  switch (fieldType) {
    case "NUMBER":
      return "number";
    case "DATE":
      return "date";
    case "DATETIME":
      return "datetime-local";
    case "EMAIL":
      return "email";
    case "PHONE":
      return "tel";
    case "URL":
      return "url";
    default:
      return "text";
  }
}

/** Raw string form values -> the JS types the rest of the app expects (reports/rollups do arithmetic on NUMBER properties, so they can't stay strings). */
export function coerceProperties(properties: PropertyDefinitionDto[], values: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const p of properties) {
    // CALCULATION is always server-derived - never submit a client value,
    // the API discards it anyway (stripCalculatedProperties).
    if (p.fieldType === "CALCULATION") continue;
    const raw = values[p.name];
    if (raw === undefined || raw === "") continue;
    if (p.fieldType === "NUMBER") out[p.name] = Number(raw);
    else if (p.fieldType === "BOOLEAN") out[p.name] = raw === "true";
    else if (p.fieldType === "MULTI_SELECT") out[p.name] = raw.split(",").filter(Boolean);
    else out[p.name] = raw;
  }
  return out;
}

export function PropertyInput({
  property,
  value,
  onChange,
  users,
}: {
  property: PropertyDefinitionDto;
  value: string;
  onChange: (value: string) => void;
  users: UserDto[];
}) {
  if (property.fieldType === "ENUM") {
    const choices = property.options?.choices ?? [];
    return (
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{property.label}</option>
        {choices.map((choice) => (
          <option key={choice} value={choice}>
            {choice}
          </option>
        ))}
      </select>
    );
  }
  if (property.fieldType === "MULTI_SELECT") {
    const choices = property.options?.choices ?? [];
    const selected = new Set(value ? value.split(",").filter(Boolean) : []);
    function toggle(choice: string, checked: boolean) {
      if (checked) selected.add(choice);
      else selected.delete(choice);
      onChange([...selected].join(","));
    }
    return (
      <fieldset className="multiselect-field">
        <legend>{property.label}</legend>
        {choices.map((choice) => (
          <label key={choice} className="checkbox-field">
            <input type="checkbox" checked={selected.has(choice)} onChange={(e) => toggle(choice, e.target.checked)} />
            {choice}
          </label>
        ))}
      </fieldset>
    );
  }
  if (property.fieldType === "CALCULATION") {
    // Always server-derived - never editable, see coerceProperties above.
    return <input type="text" value={value} disabled placeholder={`${property.label} (calculated)`} />;
  }
  if (property.fieldType === "USER") {
    return (
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{property.label}</option>
        {users.map((u) => (
          <option key={u.id} value={u.id}>
            {u.name}
          </option>
        ))}
      </select>
    );
  }
  if (property.fieldType === "BOOLEAN") {
    return (
      <label className="checkbox-field">
        <input type="checkbox" checked={value === "true"} onChange={(e) => onChange(e.target.checked ? "true" : "false")} />
        {property.label}
      </label>
    );
  }
  return (
    <input
      type={inputTypeFor(property.fieldType)}
      placeholder={property.label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/** Only fetched when an object type actually has a USER-typed property -
 * every other page shouldn't pay for a /users round trip it'll never use. */
export function useUsersIfNeeded(objectType: ObjectTypeDto): UserDto[] {
  const [users, setUsers] = useState<UserDto[]>([]);
  const needsUsers = objectType.properties.some((p) => p.fieldType === "USER");

  useEffect(() => {
    if (!needsUsers) {
      setUsers([]);
      return;
    }
    api.listUsers().then(setUsers).catch(() => setUsers([]));
  }, [needsUsers]);

  return users;
}
