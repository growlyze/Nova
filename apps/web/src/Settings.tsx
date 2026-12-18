import { useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import {
  api,
  CAPABILITIES,
  type AssociationDefinitionDto,
  type Capability,
  type EmailSuppressionDto,
  type SubscriptionTypeDto,
  type FieldPermissionRule,
  type TwilioConnectionDto,
  type ObjectActionScope,
  type ObjectPermissionRule,
  type ObjectTypeDto,
  type PermissionSetDto,
  type PropertyDefinitionDto,
  type TeamDto,
  type UserDto,
} from "./api.js";
import { useSession } from "./session.js";
import { useObjectTypes } from "./objectTypesContext.js";
import { IntegrationsSettings } from "./IntegrationsSettings.js";
import { ConnectedApps } from "./ConnectedApps.js";
import { SlideOver } from "./SlideOver.js";

function RoleBadge({ role }: { role: string }) {
  const className =
    role === "owner" ? "role-badge-owner" : role === "admin" ? "role-badge-admin" : "role-badge-member";
  return <span className={className}>{role}</span>;
}

const FIELD_TYPES = [
  "TEXT",
  "NUMBER",
  "BOOLEAN",
  "DATE",
  "DATETIME",
  "ENUM",
  "EMAIL",
  "PHONE",
  "URL",
  "USER",
  "MULTI_SELECT",
  "CALCULATION",
  "FILE",
];
type SettingsTab = "team" | "objects" | "account" | "email" | "calling" | "integrations" | "connectedApps";
const VALID_TABS = new Set<SettingsTab>(["team", "objects", "account", "email", "calling", "integrations", "connectedApps"]);

/**
 * HubSpot-style grouped left-rail navigation (added 2026-12-08, see
 * docs/ARCHITECTURE.md -> "Settings navigation regrouped") - replaces the
 * old flat `.tabs` bar (still used as-is by other pages - this is its own
 * `.settings-nav`, not a restyle of the shared class). Also moves
 * EmailSuppressionsSection/TwilioSection OUT of AccountTab into their own
 * "Email"/"Calling" destinations: HubSpot treats deliverability and
 * calling setup as their own settings categories, not sub-sections of
 * "Account", and burying them there was the actual miscategorization a
 * live screenshot of HubSpot's own settings nav flagged - this grouping is
 * mechanical/cosmetic, not a rebuild of any of the underlying sections.
 */
const SETTINGS_NAV: { label: string; items: { tab: SettingsTab; label: string }[] }[] = [
  {
    label: "Account Management",
    items: [
      { tab: "account", label: "Account" },
      { tab: "team", label: "Users & Teams" },
      { tab: "objects", label: "Objects & properties" },
    ],
  },
  {
    label: "Email & Calling",
    items: [
      { tab: "email", label: "Email" },
      { tab: "calling", label: "Calling" },
    ],
  },
  {
    label: "Integrations",
    items: [
      { tab: "integrations", label: "API & Webhooks" },
      { tab: "connectedApps", label: "Connected apps" },
    ],
  },
];

export function Settings() {
  const { me } = useSession();
  const [searchParams] = useSearchParams();
  const requestedTab = searchParams.get("tab");
  const initialTab: SettingsTab = VALID_TABS.has(requestedTab as SettingsTab) ? (requestedTab as SettingsTab) : "team";
  const [tab, setTab] = useState<SettingsTab>(initialTab);

  if (me.capabilities.length === 0) {
    return (
      <section>
        <h2>Settings</h2>
        <p>You don't have access to Settings.</p>
      </section>
    );
  }

  return (
    <section>
      <h2>Settings</h2>
      <div className="settings-layout">
        <nav className="settings-nav">
          {SETTINGS_NAV.map((group) => (
            <div className="settings-nav-group" key={group.label}>
              <div className="settings-nav-group-label">{group.label}</div>
              {group.items.map((item) => (
                <button
                  key={item.tab}
                  type="button"
                  className={`settings-nav-item${tab === item.tab ? " active" : ""}`}
                  onClick={() => setTab(item.tab)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="settings-content">
          {tab === "team" && <TeamTab />}
          {tab === "objects" && <ObjectsTab />}
          {tab === "account" && <AccountTab />}
          {tab === "email" && <EmailTab />}
          {tab === "calling" && <CallingTab />}
          {tab === "integrations" && <IntegrationsSettings />}
          {tab === "connectedApps" && <ConnectedApps />}
        </div>
      </div>
    </section>
  );
}

function TeamTab() {
  const { me } = useSession();
  const [searchParams] = useSearchParams();
  const canManage = me.capabilities.includes("manage_team");
  const [users, setUsers] = useState<UserDto[]>([]);
  const [permissionSets, setPermissionSets] = useState<PermissionSetDto[]>([]);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState("member");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingInviteLink, setPendingInviteLink] = useState<string | null>(null);
  const [showInvite, setShowInvite] = useState(canManage && searchParams.get("invite") === "1");

  async function refresh() {
    try {
      const [u, p] = await Promise.all([api.listUsers(), api.listPermissionSets()]);
      setUsers(u);
      setPermissionSets(p);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load team");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function invite(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setPendingInviteLink(null);
    try {
      const result = await api.inviteUser({ email, name, role });
      setEmail("");
      setName("");
      setRole("member");
      setShowInvite(false);
      if (result.emailSent) {
        setNotice(`Invite sent to ${email}.`);
      } else {
        // Email delivery isn't guaranteed to be configured (or can fail
        // transiently) - the invite link itself is still valid, so don't
        // block the action on delivery, just hand the admin the link to
        // share manually instead.
        setNotice(`Couldn't email the invite to ${email} - copy the link below and share it directly.`);
        setPendingInviteLink(result.acceptUrl);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send invite");
    }
  }

  async function changeRole(userId: string, newRole: string) {
    try {
      await api.updateUserRole(userId, newRole);
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update role");
    }
  }

  async function changePermissionSet(userId: string, permissionSetId: string) {
    try {
      await api.updateUserPermissionSet(userId, permissionSetId || null);
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update permission set");
    }
  }

  async function remove(userId: string) {
    try {
      await api.removeUser(userId);
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove user");
    }
  }

  return (
    <div>
      <div className="settings-section">
        <div className="settings-section-header">
          <h3>People</h3>
          {canManage && (
            <button type="button" onClick={() => setShowInvite(true)}>
              + Invite
            </button>
          )}
        </div>
        {error && <p className="error">{error}</p>}
        {notice && <p>{notice}</p>}
        {pendingInviteLink && (
          <div className="inline-form">
            <input readOnly value={pendingInviteLink} onFocus={(e) => e.target.select()} />
            <button type="button" onClick={() => navigator.clipboard.writeText(pendingInviteLink)}>
              Copy link
            </button>
          </div>
        )}
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Role</th>
              <th>Permission set</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td>{u.name}</td>
                <td>{u.email}</td>
                <td>
                  {canManage ? (
                    <select value={u.role} onChange={(e) => changeRole(u.id, e.target.value)}>
                      <option value="member">Member</option>
                      <option value="admin">Admin</option>
                      <option value="owner">Owner</option>
                    </select>
                  ) : (
                    <RoleBadge role={u.role} />
                  )}
                </td>
                <td>
                  <select
                    value={u.permissionSetId ?? ""}
                    onChange={(e) => changePermissionSet(u.id, e.target.value)}
                    disabled={!canManage}
                  >
                    <option value="">(use role above)</option>
                    {permissionSets.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="settings-table-actions">
                  {canManage && (
                    <button type="button" className="btn-danger-link" onClick={() => remove(u.id)}>
                      Remove
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showInvite && (
        <SlideOver title="Invite someone" onClose={() => setShowInvite(false)}>
          <form className="inline-form" onSubmit={invite}>
            <input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} required />
            <input placeholder="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            <select value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="member">Member</option>
              <option value="admin">Admin</option>
              <option value="owner">Owner</option>
            </select>
            <button type="submit">Send invite</button>
          </form>
          {error && <p className="error">{error}</p>}
        </SlideOver>
      )}

      <PermissionSetsSection canManage={canManage} permissionSets={permissionSets} onChanged={refresh} />
      <TeamsSection canManage={canManage} users={users} />
    </div>
  );
}

function PermissionSetsSection({
  canManage,
  permissionSets,
  onChanged,
}: {
  canManage: boolean;
  permissionSets: PermissionSetDto[];
  onChanged: () => void;
}) {
  const [name, setName] = useState("");
  const [capabilities, setCapabilities] = useState<Set<Capability>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  function toggle(capability: Capability) {
    setCapabilities((prev) => {
      const next = new Set(prev);
      if (next.has(capability)) next.delete(capability);
      else next.add(capability);
      return next;
    });
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.createPermissionSet({ name, capabilities: Array.from(capabilities) });
      setName("");
      setCapabilities(new Set());
      setShowCreate(false);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create permission set");
    }
  }

  async function remove(permissionSetId: string) {
    await api.deletePermissionSet(permissionSetId);
    onChanged();
  }

  const [expandedId, setExpandedId] = useState<string | null>(null);

  return (
    <div className="settings-section">
      <div className="settings-section-header">
        <h3>Permission sets</h3>
        {canManage && (
          <button type="button" onClick={() => setShowCreate(true)}>
            + Create permission set
          </button>
        )}
      </div>
      <p className="nova-hint">A named, custom alternative to the fixed owner/admin/member role - assign one to a person above instead.</p>
      {error && <p className="error">{error}</p>}
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Capabilities</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {permissionSets.map((p) => (
            <tr key={p.id}>
              <td>{p.name}</td>
              <td>{p.capabilities.join(", ")}</td>
              <td className="settings-table-actions">
                <button type="button" className="btn-secondary" onClick={() => setExpandedId(expandedId === p.id ? null : p.id)}>
                  {expandedId === p.id ? "Hide object permissions" : "Object permissions"}
                </button>
                {canManage && (
                  <button type="button" className="btn-danger-link" onClick={() => remove(p.id)}>
                    Delete
                  </button>
                )}
              </td>
            </tr>
          ))}
          {permissionSets.length === 0 && (
            <tr>
              <td colSpan={3}>No permission sets yet.</td>
            </tr>
          )}
        </tbody>
      </table>
      {expandedId && (
        <>
          <ObjectPermissionsEditor permissionSetId={expandedId} canManage={canManage} />
          <FieldPermissionsEditor permissionSetId={expandedId} canManage={canManage} />
        </>
      )}

      {showCreate && (
        <SlideOver title="Create permission set" onClose={() => setShowCreate(false)}>
          <form className="inline-form" onSubmit={create}>
            <input placeholder="Name (e.g. Billing manager)" value={name} onChange={(e) => setName(e.target.value)} required />
            {CAPABILITIES.map((c) => (
              <label key={c} className="checkbox-field">
                <input type="checkbox" checked={capabilities.has(c)} onChange={() => toggle(c)} />
                {c}
              </label>
            ))}
            <button type="submit" disabled={capabilities.size === 0}>
              Create permission set
            </button>
          </form>
        </SlideOver>
      )}
    </div>
  );
}

const DEFAULT_RULE = { canView: true, canCreate: true, editScope: "ALL" as const, deleteScope: "ALL" as const };

// Action-level scope (added 2026-12-15, see docs/ARCHITECTURE.md ->
// "Action-level scope for object permissions") - a real HubSpot community
// request: let a rep edit/delete their own records without also being able
// to touch a teammate's.
const SCOPE_OPTIONS: { value: ObjectActionScope; label: string }[] = [
  { value: "ALL", label: "Everyone's records" },
  { value: "TEAM", label: "Own + team's records" },
  { value: "OWN", label: "Only own records" },
  { value: "NONE", label: "Not allowed" },
];

function ObjectPermissionsEditor({ permissionSetId, canManage }: { permissionSetId: string; canManage: boolean }) {
  const { objectTypes } = useObjectTypes();
  const [rules, setRules] = useState<Map<string, ObjectPermissionRule>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setNotice(null);
    api
      .getObjectPermissions(permissionSetId)
      .then((existing) => {
        const map = new Map<string, ObjectPermissionRule>();
        for (const r of existing) map.set(r.objectTypeName, r);
        setRules(map);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load object permissions"));
  }, [permissionSetId]);

  function ruleFor(objectTypeName: string): ObjectPermissionRule {
    return rules.get(objectTypeName) ?? { objectTypeName, ...DEFAULT_RULE };
  }

  function toggleBoolean(objectTypeName: string, field: "canView" | "canCreate") {
    setRules((prev) => {
      const next = new Map(prev);
      const current = next.get(objectTypeName) ?? { objectTypeName, ...DEFAULT_RULE };
      next.set(objectTypeName, { ...current, [field]: !current[field] });
      return next;
    });
  }

  function setScope(objectTypeName: string, field: "editScope" | "deleteScope", value: ObjectActionScope) {
    setRules((prev) => {
      const next = new Map(prev);
      const current = next.get(objectTypeName) ?? { objectTypeName, ...DEFAULT_RULE };
      next.set(objectTypeName, { ...current, [field]: value });
      return next;
    });
  }

  async function save() {
    setError(null);
    setNotice(null);
    try {
      // Only send object types that are actually restricted (not every
      // flag/scope at its unrestricted default) - an "allow everything" row
      // is unnecessary data; a rule's absence already means unrestricted
      // (see docs/ARCHITECTURE.md -> "Finer permission matrix").
      const toSend = Array.from(rules.values()).filter(
        (r) => !(r.canView && r.canCreate && r.editScope === "ALL" && r.deleteScope === "ALL"),
      );
      await api.setObjectPermissions(permissionSetId, toSend);
      setNotice("Saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save object permissions");
    }
  }

  return (
    <div className="object-type-card">
      <strong>Object permissions</strong>
      <p>
        Unchecking a box restricts view/create for this permission set on that object type. Edit/Delete use a scope
        instead - "Only own records" and "Own + team's records" are checked against that record's owner and team.
        Everything starts unrestricted.
      </p>
      {error && <p className="error">{error}</p>}
      {notice && <p>{notice}</p>}
      <table>
        <thead>
          <tr>
            <th>Object type</th>
            <th>View</th>
            <th>Create</th>
            <th>Edit</th>
            <th>Delete</th>
          </tr>
        </thead>
        <tbody>
          {objectTypes.map((t) => {
            const rule = ruleFor(t.name);
            return (
              <tr key={t.id}>
                <td>{t.label}</td>
                {(["canView", "canCreate"] as const).map((field) => (
                  <td key={field}>
                    <input
                      type="checkbox"
                      checked={rule[field]}
                      disabled={!canManage}
                      onChange={() => toggleBoolean(t.name, field)}
                    />
                  </td>
                ))}
                {(["editScope", "deleteScope"] as const).map((field) => (
                  <td key={field}>
                    <select value={rule[field]} disabled={!canManage} onChange={(e) => setScope(t.name, field, e.target.value as ObjectActionScope)}>
                      {SCOPE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
      {canManage && (
        <button type="button" onClick={save}>
          Save object permissions
        </button>
      )}
    </div>
  );
}

function FieldPermissionsEditor({ permissionSetId, canManage }: { permissionSetId: string; canManage: boolean }) {
  const { objectTypes } = useObjectTypes();
  const [objectTypeName, setObjectTypeName] = useState("");
  const [rules, setRules] = useState<Map<string, FieldPermissionRule>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (objectTypes[0] && !objectTypeName) setObjectTypeName(objectTypes[0].name);
  }, [objectTypes, objectTypeName]);

  useEffect(() => {
    setNotice(null);
    api
      .getFieldPermissions(permissionSetId)
      .then((existing) => {
        const map = new Map<string, FieldPermissionRule>();
        for (const r of existing) if (r.objectType.name === objectTypeName) map.set(r.propertyName, r);
        setRules(map);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load field permissions"));
  }, [permissionSetId, objectTypeName]);

  const properties = objectTypes.find((t) => t.name === objectTypeName)?.properties ?? [];

  function ruleFor(propertyName: string): FieldPermissionRule {
    return rules.get(propertyName) ?? { propertyName, canView: true, canEdit: true };
  }

  function toggle(propertyName: string, field: "canView" | "canEdit") {
    setRules((prev) => {
      const next = new Map(prev);
      const current = next.get(propertyName) ?? { propertyName, canView: true, canEdit: true };
      next.set(propertyName, { ...current, [field]: !current[field] });
      return next;
    });
  }

  async function save() {
    setError(null);
    setNotice(null);
    try {
      // Same "only send what's actually restricted" convention as
      // ObjectPermissionsEditor - a property's absence already means
      // unrestricted.
      const toSend = Array.from(rules.values()).filter((r) => !(r.canView && r.canEdit));
      await api.setFieldPermissions(permissionSetId, objectTypeName, toSend);
      setNotice("Saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save field permissions");
    }
  }

  return (
    <div className="object-type-card">
      <strong>Field-level permissions</strong>
      <p>Restrict which individual properties of one object type this permission set can view/edit - e.g. hiding an SSN field.</p>
      <select value={objectTypeName} onChange={(e) => setObjectTypeName(e.target.value)}>
        {objectTypes.map((t) => (
          <option key={t.id} value={t.name}>
            {t.label}
          </option>
        ))}
      </select>
      {error && <p className="error">{error}</p>}
      {notice && <p>{notice}</p>}
      <table>
        <thead>
          <tr>
            <th>Property</th>
            <th>View</th>
            <th>Edit</th>
          </tr>
        </thead>
        <tbody>
          {properties.map((p) => {
            const rule = ruleFor(p.name);
            return (
              <tr key={p.name}>
                <td>{p.label}</td>
                <td>
                  <input type="checkbox" checked={rule.canView} disabled={!canManage} onChange={() => toggle(p.name, "canView")} />
                </td>
                <td>
                  <input type="checkbox" checked={rule.canEdit} disabled={!canManage} onChange={() => toggle(p.name, "canEdit")} />
                </td>
              </tr>
            );
          })}
          {properties.length === 0 && (
            <tr>
              <td colSpan={3}>No properties on this object type.</td>
            </tr>
          )}
        </tbody>
      </table>
      {canManage && (
        <button type="button" onClick={save}>
          Save field permissions
        </button>
      )}
    </div>
  );
}

function EmailSuppressionsSection() {
  const [suppressions, setSuppressions] = useState<EmailSuppressionDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [newEmail, setNewEmail] = useState("");
  const [newReason, setNewReason] = useState("bounced");
  const [adding, setAdding] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState<string | null>(null);
  const [webhookPanelOpen, setWebhookPanelOpen] = useState(false);

  function refresh() {
    api.listEmailSuppressions().then(setSuppressions).catch((err) => setError(err instanceof Error ? err.message : "Failed to load"));
  }

  useEffect(() => {
    refresh();
  }, []);

  async function remove(id: string) {
    await api.removeEmailSuppression(id);
    refresh();
  }

  async function addSuppression(e: FormEvent) {
    e.preventDefault();
    if (!newEmail.trim()) return;
    setAdding(true);
    try {
      await api.createEmailSuppression(newEmail.trim(), newReason);
      setNewEmail("");
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add suppression");
    } finally {
      setAdding(false);
    }
  }

  function toggleWebhookPanel() {
    setWebhookPanelOpen((open) => !open);
    if (!webhookUrl) {
      api.getEmailBounceWebhookUrl().then((r) => setWebhookUrl(r.url)).catch(() => {});
    }
  }

  return (
    <div className="settings-section">
      <h3>Unsubscribed / suppressed emails</h3>
      <p className="nova-hint">Addresses that clicked the unsubscribe link on a marketing email - they're skipped on future sends.</p>
      {error && <p className="error">{error}</p>}
      <form onSubmit={addSuppression} className="inline-form">
        <input
          type="email"
          placeholder="email@example.com"
          value={newEmail}
          onChange={(e) => setNewEmail(e.target.value)}
          required
        />
        <select value={newReason} onChange={(e) => setNewReason(e.target.value)}>
          <option value="bounced">Bounced</option>
          <option value="complained">Complained</option>
          <option value="unsubscribed">Unsubscribed</option>
        </select>
        <button type="submit" disabled={adding}>
          Add suppression
        </button>
      </form>
      <button type="button" className="btn-secondary" onClick={toggleWebhookPanel}>
        {webhookPanelOpen ? "Hide" : "Show"} bounce & complaint webhook URL
      </button>
      {webhookPanelOpen && (
        <div className="nova-hint">
          {webhookUrl ? (
            <>
              <p>
                Point your email provider's bounce/complaint webhook (SES/SNS, SendGrid Event Webhook, Mailgun, Postmark, etc.) at
                this URL to have hard bounces and spam complaints suppress automatically instead of only via the unsubscribe link:
              </p>
              <code>{webhookUrl}</code>
            </>
          ) : (
            <p>Loading...</p>
          )}
        </div>
      )}
      <table>
        <thead>
          <tr>
            <th>Email</th>
            <th>Reason</th>
            <th>Date</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {suppressions.map((s) => (
            <tr key={s.id}>
              <td>{s.email}</td>
              <td>{s.reason}</td>
              <td>{new Date(s.createdAt).toLocaleDateString()}</td>
              <td className="settings-table-actions">
                <button type="button" className="btn-secondary" onClick={() => remove(s.id)}>
                  Re-allow
                </button>
              </td>
            </tr>
          ))}
          {suppressions.length === 0 && (
            <tr>
              <td colSpan={4}>No suppressed addresses.</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function SubscriptionTypesSection() {
  const [types, setTypes] = useState<SubscriptionTypeDto[]>([]);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  function refresh() {
    api.listSubscriptionTypes().then(setTypes).catch((err) => setError(err instanceof Error ? err.message : "Failed to load"));
  }

  useEffect(() => {
    refresh();
  }, []);

  async function create(e: FormEvent) {
    e.preventDefault();
    try {
      await api.createSubscriptionType(name);
      setName("");
      setError(null);
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create subscription type");
    }
  }

  async function remove(id: string) {
    await api.deleteSubscriptionType(id);
    refresh();
  }

  return (
    <div className="settings-section">
      <h3>Email subscription types</h3>
      <p className="nova-hint">
        Categories a contact can opt out of individually (e.g. "Product updates", "Promotions") via the preference
        center link on marketing emails, instead of only an all-or-nothing unsubscribe. Tag an email blast with one
        when creating it.
      </p>
      {error && <p className="error">{error}</p>}
      <form className="inline-form" onSubmit={create}>
        <input placeholder="Name (e.g. Product updates)" value={name} onChange={(e) => setName(e.target.value)} required />
        <button type="submit">Add</button>
      </form>
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {types.map((t) => (
            <tr key={t.id}>
              <td>{t.name}</td>
              <td className="settings-table-actions">
                <button type="button" className="btn-secondary" onClick={() => remove(t.id)}>
                  Delete
                </button>
              </td>
            </tr>
          ))}
          {types.length === 0 && (
            <tr>
              <td colSpan={2}>No subscription types yet.</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function TwilioSection() {
  const [status, setStatus] = useState<TwilioConnectionDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  function refresh() {
    api.getTwilioConnection().then(setStatus).catch(() => setStatus(null));
  }
  useEffect(refresh, []);

  async function connect() {
    setError(null);
    setConnecting(true);
    try {
      await api.connectTwilio();
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to enable calling");
    } finally {
      setConnecting(false);
    }
  }

  async function disconnect() {
    await api.disconnectTwilio();
    refresh();
  }

  return (
    <div className="settings-section">
      <h3>Calling</h3>
      <p className="nova-hint">A real phone number is provisioned for you automatically - no Twilio account or API keys needed.</p>
      {error && <p className="error">{error}</p>}
      {status?.connected ? (
        <>
          <p>
            Calling enabled - your number is <code>{status.fromNumber}</code>.
          </p>
          <button type="button" className="btn-secondary" onClick={disconnect}>
            Disable calling
          </button>
        </>
      ) : (
        <button type="button" onClick={connect} disabled={connecting}>
          {connecting ? "Setting up your number..." : "Enable calling"}
        </button>
      )}
    </div>
  );
}

function TeamsSection({ canManage, users }: { canManage: boolean; users: UserDto[] }) {
  const [teams, setTeams] = useState<TeamDto[]>([]);
  const [name, setName] = useState("");
  const [addMemberFor, setAddMemberFor] = useState<string | null>(null);
  const [pickedUserId, setPickedUserId] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      setTeams(await api.listTeams());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load teams");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.createTeam(name);
      setName("");
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create team");
    }
  }

  async function remove(teamId: string) {
    await api.deleteTeam(teamId);
    refresh();
  }

  async function addMember(teamId: string) {
    if (!pickedUserId) return;
    await api.addTeamMember(teamId, pickedUserId);
    setPickedUserId("");
    setAddMemberFor(null);
    refresh();
  }

  async function removeMember(teamId: string, userId: string) {
    await api.removeTeamMember(teamId, userId);
    refresh();
  }

  return (
    <div className="settings-section">
      <div className="settings-section-header">
        <h3>Teams</h3>
      </div>
      <p className="nova-hint">
        Restrict any record to a team via the "Visibility" field on that record's own detail page - an owner/admin always
        sees everything regardless.
      </p>
      {canManage && (
        <form className="inline-form" onSubmit={create}>
          <input placeholder="Team name" value={name} onChange={(e) => setName(e.target.value)} required />
          <button type="submit">Create team</button>
        </form>
      )}
      {error && <p className="error">{error}</p>}
      {teams.map((t) => (
        <div key={t.id} className="object-type-card">
          <div className="settings-section-header">
            <strong>{t.name}</strong>
            {canManage && (
              <button type="button" className="btn-danger-link" onClick={() => remove(t.id)}>
                Delete team
              </button>
            )}
          </div>
          <ul className="property-list">
            {t.members.map((m) => (
              <li key={m.user.id}>
                {m.user.name}
                {canManage && (
                  <button type="button" className="btn-danger-link" onClick={() => removeMember(t.id, m.user.id)}>
                    x
                  </button>
                )}
              </li>
            ))}
            {t.members.length === 0 && <li>No members yet.</li>}
          </ul>
          {canManage && (
            <div className="inline-form">
              {addMemberFor === t.id ? (
                <>
                  <select value={pickedUserId} onChange={(e) => setPickedUserId(e.target.value)}>
                    <option value="">Pick a person...</option>
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                  <button type="button" onClick={() => addMember(t.id)}>
                    Add
                  </button>
                </>
              ) : (
                <button type="button" className="btn-secondary" onClick={() => setAddMemberFor(t.id)}>
                  + Add member
                </button>
              )}
            </div>
          )}
        </div>
      ))}
      {teams.length === 0 && <p>No teams yet.</p>}
    </div>
  );
}

function ObjectsTab() {
  const { objectTypes, refresh } = useObjectTypes();
  const [name, setName] = useState("");
  const [label, setLabel] = useState("");
  const [pluralLabel, setPluralLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [showCreateType, setShowCreateType] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const selected = objectTypes.find((t) => t.id === selectedId) ?? objectTypes[0];

  async function createType(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const created = await api.createObjectType({ name, label, pluralLabel });
      setName("");
      setLabel("");
      setPluralLabel("");
      setShowCreateType(false);
      setSelectedId(created.id);
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create object type");
    }
  }

  return (
    <div className="settings-section">
      <div className="settings-section-header">
        <h3>Objects &amp; properties</h3>
        <button type="button" onClick={() => setShowCreateType(true)}>
          + Create object type
        </button>
      </div>
      <div className="object-type-picker">
        {objectTypes.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`object-type-picker-item${selected?.id === t.id ? " active" : ""}`}
            onClick={() => setSelectedId(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {selected && <ObjectTypeCard objectType={selected} onChanged={refresh} />}
      {!selected && <p>No object types yet.</p>}

      {showCreateType && (
        <SlideOver title="New object type" onClose={() => setShowCreateType(false)}>
          <form className="inline-form" onSubmit={createType}>
            <input placeholder="machine name (e.g. project)" value={name} onChange={(e) => setName(e.target.value)} required />
            <input placeholder="Label (e.g. Project)" value={label} onChange={(e) => setLabel(e.target.value)} required />
            <input
              placeholder="Plural label (e.g. Projects)"
              value={pluralLabel}
              onChange={(e) => setPluralLabel(e.target.value)}
              required
            />
            <button type="submit">Create object type</button>
          </form>
          {error && <p className="error">{error}</p>}
        </SlideOver>
      )}
      <AssociationLabelsSection />
    </div>
  );
}

/**
 * Primary company / structured association labels (added 2026-12-11) -
 * admin-side manager for pre-defined, reusable AssociationDefinition
 * labels per object-type pair, so the record sidebar can offer a
 * picklist instead of free text (see RecordSidebar.tsx's SidebarCard).
 * Creating/deleting a label here is independent of any actual
 * association existing - `createAssociationDefinition` doesn't require
 * one, unlike `getOrCreateAssociationDefinition`'s implicit path.
 */
function AssociationLabelsSection() {
  const { objectTypes } = useObjectTypes();
  const [definitions, setDefinitions] = useState<AssociationDefinitionDto[]>([]);
  const [fromObjectType, setFromObjectType] = useState("");
  const [toObjectType, setToObjectType] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);

  function refresh() {
    api.listAssociationDefinitions().then(setDefinitions).catch(() => setDefinitions([]));
  }

  useEffect(refresh, []);

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.createAssociationDefinition({ fromObjectType, toObjectType, label });
      setLabel("");
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add label");
    }
  }

  async function remove(id: string) {
    try {
      await api.deleteAssociationDefinition(id);
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove label");
    }
  }

  const grouped = new Map<string, AssociationDefinitionDto[]>();
  for (const d of definitions) {
    const key = `${d.fromObjectType}→${d.toObjectType}`;
    const list = grouped.get(key);
    if (list) list.push(d);
    else grouped.set(key, [d]);
  }
  const typeLabel = (name: string) => objectTypes.find((t) => t.name === name)?.label ?? name;

  return (
    <div className="settings-section">
      <div className="settings-section-header">
        <h3>Association labels</h3>
      </div>
      <p className="nova-hint">
        Pre-define a reusable picklist of labels for a pair of object types (e.g. "Decision maker" from Contact to
        Company) - the record sidebar's "+ Add" form offers these instead of free text once at least one exists for
        that exact pair.
      </p>
      <form className="inline-form" onSubmit={create}>
        <select value={fromObjectType} onChange={(e) => setFromObjectType(e.target.value)} required>
          <option value="">From...</option>
          {objectTypes.map((t) => (
            <option key={t.name} value={t.name}>
              {t.label}
            </option>
          ))}
        </select>
        <select value={toObjectType} onChange={(e) => setToObjectType(e.target.value)} required>
          <option value="">To...</option>
          {objectTypes.map((t) => (
            <option key={t.name} value={t.name}>
              {t.label}
            </option>
          ))}
        </select>
        <input placeholder="Label (e.g. decision_maker)" value={label} onChange={(e) => setLabel(e.target.value)} required />
        <button type="submit">+ Add label</button>
      </form>
      {error && <p className="error">{error}</p>}
      {[...grouped.entries()].map(([pairKey, defs]) => (
        <div key={pairKey} className="object-type-card">
          <strong>
            {typeLabel(defs[0].fromObjectType)} &rarr; {typeLabel(defs[0].toObjectType)}
          </strong>
          <ul className="sidebar-card-list">
            {defs.map((d) => (
              <li key={d.id} className="sidebar-card-row">
                <span>{d.label}</span>
                <button type="button" className="danger-button" onClick={() => remove(d.id)}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {definitions.length === 0 && <p className="nova-hint">No labels pre-defined yet - every pair still uses free text.</p>}
    </div>
  );
}

/**
 * Edit affordance for an existing property's record-detail layout
 * metadata (group/isPinned/label) - added 2026-12-04 alongside Key
 * properties/All properties in ObjectWorkspace.tsx's RecordDetail. Only
 * these three fields are editable here; see updateProperty's doc comment
 * in propertiesService.ts for why fieldType/name/isUnique/isRequired
 * aren't (they have real data implications this app doesn't yet migrate
 * safely).
 */
function PropertyRow({
  objectTypeName,
  property,
  onChanged,
}: {
  objectTypeName: string;
  property: PropertyDefinitionDto;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(property.label);
  const [group, setGroup] = useState(property.group ?? "");
  const [isPinned, setIsPinned] = useState(!!property.isPinned);
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.updateProperty(objectTypeName, property.name, { label, group: group || null, isPinned });
      setEditing(false);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update property");
    }
  }

  if (!editing) {
    return (
      <tr>
        <td>{property.label}</td>
        <td className="property-type">{property.name}</td>
        <td>{property.fieldType}</td>
        <td>{property.group || <span className="nova-hint">-</span>}</td>
        <td>{property.isPinned && <span className="role-badge">pinned</span>}</td>
        <td className="settings-table-actions">
          <button type="button" className="btn-secondary" onClick={() => setEditing(true)}>
            Edit
          </button>
        </td>
      </tr>
    );
  }

  return (
    <tr>
      <td colSpan={6}>
        <form className="inline-form" onSubmit={save}>
          <input placeholder="Label" value={label} onChange={(e) => setLabel(e.target.value)} required />
          <input placeholder="Group (e.g. Contact information)" value={group} onChange={(e) => setGroup(e.target.value)} />
          <label className="checkbox-field">
            <input type="checkbox" checked={isPinned} onChange={(e) => setIsPinned(e.target.checked)} />
            Pinned (key property)
          </label>
          <button type="submit">Save</button>
          <button type="button" className="btn-secondary" onClick={() => setEditing(false)}>
            Cancel
          </button>
        </form>
        {error && <p className="error">{error}</p>}
      </td>
    </tr>
  );
}

function ObjectTypeCard({ objectType, onChanged }: { objectType: ObjectTypeDto; onChanged: () => void }) {
  const [propName, setPropName] = useState("");
  const [propLabel, setPropLabel] = useState("");
  const [fieldType, setFieldType] = useState("TEXT");
  const [propGroup, setPropGroup] = useState("");
  const [propPinned, setPropPinned] = useState(false);
  const [propChoices, setPropChoices] = useState("");
  const [propFormula, setPropFormula] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);

  async function addProperty(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      let options: { choices?: string[]; formula?: string } | undefined;
      if (fieldType === "ENUM" || fieldType === "MULTI_SELECT") {
        const choices = propChoices
          .split(/[,\n]/)
          .map((c) => c.trim())
          .filter(Boolean);
        if (choices.length > 0) options = { choices };
      } else if (fieldType === "CALCULATION") {
        options = { formula: propFormula.trim() };
      }
      await api.createProperty(objectType.name, {
        name: propName,
        label: propLabel,
        fieldType,
        group: propGroup || null,
        isPinned: propPinned,
        options,
      });
      setPropName("");
      setPropLabel("");
      setFieldType("TEXT");
      setPropGroup("");
      setPropPinned(false);
      setPropChoices("");
      setPropFormula("");
      setShowAdd(false);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add property");
    }
  }

  return (
    <div>
      <div className="settings-section-header">
        <strong>
          {objectType.label} {objectType.isSystem && <span className="role-badge">built-in</span>}
        </strong>
        <button type="button" onClick={() => setShowAdd(true)}>
          + Create property
        </button>
      </div>
      <table>
        <thead>
          <tr>
            <th>Label</th>
            <th>Internal name</th>
            <th>Field type</th>
            <th>Group</th>
            <th></th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {objectType.properties.map((p) => (
            <PropertyRow key={p.id} objectTypeName={objectType.name} property={p} onChanged={onChanged} />
          ))}
          {objectType.properties.length === 0 && (
            <tr>
              <td colSpan={6}>No properties yet.</td>
            </tr>
          )}
        </tbody>
      </table>

      {showAdd && (
        <SlideOver title={`New property on ${objectType.label}`} onClose={() => setShowAdd(false)}>
          <form className="inline-form" onSubmit={addProperty}>
            <input placeholder="machine name" value={propName} onChange={(e) => setPropName(e.target.value)} required />
            <input placeholder="Label" value={propLabel} onChange={(e) => setPropLabel(e.target.value)} required />
            <select value={fieldType} onChange={(e) => setFieldType(e.target.value)}>
              {FIELD_TYPES.map((ft) => (
                <option key={ft} value={ft}>
                  {ft}
                </option>
              ))}
            </select>
            <input placeholder="Group (optional)" value={propGroup} onChange={(e) => setPropGroup(e.target.value)} />
            <label className="checkbox-field">
              <input type="checkbox" checked={propPinned} onChange={(e) => setPropPinned(e.target.checked)} />
              Pinned
            </label>
            {(fieldType === "ENUM" || fieldType === "MULTI_SELECT") && (
              <textarea
                placeholder="Choices, comma or newline separated"
                value={propChoices}
                onChange={(e) => setPropChoices(e.target.value)}
              />
            )}
            {fieldType === "CALCULATION" && (
              <input
                placeholder="Formula, e.g. quantity * unit_price"
                value={propFormula}
                onChange={(e) => setPropFormula(e.target.value)}
                required
              />
            )}
            <button type="submit">Create property</button>
          </form>
          {error && <p className="error">{error}</p>}
        </SlideOver>
      )}
    </div>
  );
}

function AccountTab() {
  const { me, refresh } = useSession();
  const [name, setName] = useState(me.tenantName);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function rename(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await api.renameTenant(name);
      await refresh();
      setNotice("Saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to rename");
    }
  }

  const canManage = me.capabilities.includes("manage_account");

  return (
    <div>
      <div className="settings-section">
        <h3>Account</h3>
        <p>
          Tenant ID: <code>{me.tenantId}</code>
          <br />
          Slug: <code>{me.tenantSlug}</code>
          {me.teams.length > 0 && (
            <>
              <br />
              Your teams: {me.teams.map((t) => t.name).join(", ")}
            </>
          )}
          {me.permissionSetName && (
            <>
              <br />
              Permission set: {me.permissionSetName}
            </>
          )}
        </p>
        {canManage ? (
          <form className="inline-form" onSubmit={rename}>
            <input value={name} onChange={(e) => setName(e.target.value)} required />
            <button type="submit">Rename</button>
          </form>
        ) : (
          <p className="nova-hint">You don't have access to rename the account.</p>
        )}
        {notice && <p>{notice}</p>}
        {error && <p className="error">{error}</p>}
      </div>

      <div className="settings-section">
        <h3>Customer portal</h3>
        <p className="nova-hint">
          Share this link with customers - they sign in with a magic link emailed to their contact address (no
          password) and see their own tickets and quotes, read-only.
        </p>
        <code>{`${window.location.origin}/public/portal/${me.tenantSlug}`}</code>
      </div>
    </div>
  );
}

function EmailTab() {
  return (
    <div>
      <SubscriptionTypesSection />
      <EmailSuppressionsSection />
    </div>
  );
}

function CallingTab() {
  return (
    <div>
      <TwilioSection />
    </div>
  );
}
