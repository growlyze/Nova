import { useEffect, useState, type FormEvent } from "react";
import {
  api,
  API_SCOPES,
  WEBHOOK_EVENT_TYPES,
  type ApiScope,
  type ApiTokenDto,
  type CreatedApiTokenDto,
  type CreatedIncomingWebhookDto,
  type CreatedWebhookSubscriptionDto,
  type IncomingWebhookDto,
  type WebhookDeliveryDto,
  type WebhookEventType,
  type WebhookSubscriptionDto,
} from "./api.js";
import { useObjectTypes } from "./objectTypesContext.js";
import { SlideOver } from "./SlideOver.js";

export function IntegrationsSettings() {
  return (
    <div>
      <ApiTokensPanel />
      <OutgoingWebhooksPanel />
      <IncomingWebhooksPanel />
    </div>
  );
}

function ApiTokensPanel() {
  const [tokens, setTokens] = useState<ApiTokenDto[]>([]);
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<Set<ApiScope>>(new Set());
  const [justCreated, setJustCreated] = useState<CreatedApiTokenDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  async function refresh() {
    try {
      setTokens(await api.listApiTokens());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load tokens");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  function toggleScope(scope: ApiScope) {
    setScopes((prev) => {
      const next = new Set(prev);
      if (next.has(scope)) next.delete(scope);
      else next.add(scope);
      return next;
    });
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const created = await api.createApiToken({ name, scopes: Array.from(scopes) });
      setJustCreated(created);
      setName("");
      setScopes(new Set());
      setShowCreate(false);
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create token");
    }
  }

  async function revoke(tokenId: string) {
    try {
      await api.revokeApiToken(tokenId);
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke token");
    }
  }

  return (
    <div className="settings-section">
      <div className="settings-section-header">
        <h3>Private app tokens</h3>
        <button type="button" onClick={() => setShowCreate(true)}>
          + Create token
        </button>
      </div>
      <p className="nova-hint">Scoped tokens for connecting Zapier, Make, or a custom script to this account's data.</p>
      {error && <p className="error">{error}</p>}
      {justCreated && (
        <div className="secret-reveal">
          <strong>Copy this token now - you won't see it again:</strong>
          <code>{justCreated.token}</code>
        </div>
      )}
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Token</th>
            <th>Scopes</th>
            <th>Last used</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {tokens.map((t) => (
            <tr key={t.id}>
              <td>{t.name}</td>
              <td>
                <code>{t.tokenPrefix}...</code>
              </td>
              <td>{t.scopes.join(", ")}</td>
              <td>{t.lastUsedAt ? new Date(t.lastUsedAt).toLocaleString() : "never"}</td>
              <td>{t.revokedAt ? "revoked" : "active"}</td>
              <td className="settings-table-actions">
                {!t.revokedAt && (
                  <button type="button" className="btn-danger-link" onClick={() => revoke(t.id)}>
                    Revoke
                  </button>
                )}
              </td>
            </tr>
          ))}
          {tokens.length === 0 && (
            <tr>
              <td colSpan={6}>No tokens yet.</td>
            </tr>
          )}
        </tbody>
      </table>

      {showCreate && (
        <SlideOver title="New private app token" onClose={() => setShowCreate(false)}>
          <form className="inline-form" onSubmit={create}>
            <input placeholder="Token name" value={name} onChange={(e) => setName(e.target.value)} required />
            {API_SCOPES.map((scope) => (
              <label key={scope} className="checkbox-field">
                <input type="checkbox" checked={scopes.has(scope)} onChange={() => toggleScope(scope)} />
                {scope}
              </label>
            ))}
            <button type="submit" disabled={scopes.size === 0}>
              Create token
            </button>
          </form>
        </SlideOver>
      )}
    </div>
  );
}

function OutgoingWebhooksPanel() {
  const [subscriptions, setSubscriptions] = useState<WebhookSubscriptionDto[]>([]);
  const [url, setUrl] = useState("");
  const [eventTypes, setEventTypes] = useState<Set<WebhookEventType>>(new Set());
  const [justCreated, setJustCreated] = useState<CreatedWebhookSubscriptionDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deliveriesFor, setDeliveriesFor] = useState<string | null>(null);
  const [deliveries, setDeliveries] = useState<WebhookDeliveryDto[]>([]);
  const [showCreate, setShowCreate] = useState(false);

  async function refresh() {
    try {
      setSubscriptions(await api.listWebhookSubscriptions());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load webhook subscriptions");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  function toggleEvent(eventType: WebhookEventType) {
    setEventTypes((prev) => {
      const next = new Set(prev);
      if (next.has(eventType)) next.delete(eventType);
      else next.add(eventType);
      return next;
    });
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const created = await api.createWebhookSubscription({ url, eventTypes: Array.from(eventTypes) });
      setJustCreated(created);
      setUrl("");
      setEventTypes(new Set());
      setShowCreate(false);
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create webhook subscription");
    }
  }

  async function toggleActive(subscriptionId: string, isActive: boolean) {
    await api.setWebhookSubscriptionActive(subscriptionId, isActive);
    refresh();
  }

  async function remove(subscriptionId: string) {
    await api.deleteWebhookSubscription(subscriptionId);
    if (deliveriesFor === subscriptionId) setDeliveriesFor(null);
    refresh();
  }

  async function viewDeliveries(subscriptionId: string) {
    setDeliveriesFor(subscriptionId);
    setDeliveries(await api.listWebhookDeliveries(subscriptionId));
  }

  return (
    <div className="settings-section">
      <div className="settings-section-header">
        <h3>Outgoing webhooks</h3>
        <button type="button" onClick={() => setShowCreate(true)}>
          + Create subscription
        </button>
      </div>
      <p className="nova-hint">Nova POSTs a signed event to your URL when something happens.</p>
      {error && <p className="error">{error}</p>}
      {justCreated && (
        <div className="secret-reveal">
          <strong>Signing secret - copy this now, it verifies X-Nova-Signature on your end:</strong>
          <code>{justCreated.secret}</code>
        </div>
      )}
      <table>
        <thead>
          <tr>
            <th>URL</th>
            <th>Events</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {subscriptions.map((s) => (
            <tr key={s.id}>
              <td>{s.url}</td>
              <td>{s.eventTypes.join(", ")}</td>
              <td>{s.isActive ? "active" : "paused"}</td>
              <td className="settings-table-actions">
                <button type="button" className="btn-secondary" onClick={() => toggleActive(s.id, !s.isActive)}>
                  {s.isActive ? "Pause" : "Resume"}
                </button>
                <button type="button" className="btn-secondary" onClick={() => viewDeliveries(s.id)}>
                  Deliveries
                </button>
                <button type="button" className="btn-danger-link" onClick={() => remove(s.id)}>
                  Delete
                </button>
              </td>
            </tr>
          ))}
          {subscriptions.length === 0 && (
            <tr>
              <td colSpan={4}>No webhook subscriptions yet.</td>
            </tr>
          )}
        </tbody>
      </table>
      {deliveriesFor && (
        <div>
          <h4>Recent deliveries</h4>
          <table>
            <thead>
              <tr>
                <th>Event</th>
                <th>Status</th>
                <th>Attempts</th>
                <th>Error</th>
                <th>When</th>
              </tr>
            </thead>
            <tbody>
              {deliveries.map((d) => (
                <tr key={d.id}>
                  <td>{d.eventType}</td>
                  <td>{d.status}</td>
                  <td>{d.attempts}</td>
                  <td>{d.lastError ?? ""}</td>
                  <td>{new Date(d.createdAt).toLocaleString()}</td>
                </tr>
              ))}
              {deliveries.length === 0 && (
                <tr>
                  <td colSpan={5}>No deliveries yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {showCreate && (
        <SlideOver title="New outgoing webhook" onClose={() => setShowCreate(false)}>
          <form className="inline-form" onSubmit={create}>
            <input placeholder="https://your-app.example.com/webhook" type="url" value={url} onChange={(e) => setUrl(e.target.value)} required />
            {WEBHOOK_EVENT_TYPES.map((eventType) => (
              <label key={eventType} className="checkbox-field">
                <input type="checkbox" checked={eventTypes.has(eventType)} onChange={() => toggleEvent(eventType)} />
                {eventType}
              </label>
            ))}
            <button type="submit" disabled={eventTypes.size === 0}>
              Create subscription
            </button>
          </form>
        </SlideOver>
      )}
    </div>
  );
}

function IncomingWebhooksPanel() {
  const { objectTypes } = useObjectTypes();
  const [endpoints, setEndpoints] = useState<IncomingWebhookDto[]>([]);
  const [objectTypeName, setObjectTypeName] = useState("");
  const [label, setLabel] = useState("");
  const [justCreated, setJustCreated] = useState<CreatedIncomingWebhookDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  async function refresh() {
    try {
      setEndpoints(await api.listIncomingWebhooks());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load incoming webhooks");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const created = await api.createIncomingWebhook({ objectTypeName, label });
      setJustCreated(created);
      setLabel("");
      setObjectTypeName("");
      setShowCreate(false);
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create incoming webhook");
    }
  }

  async function remove(endpointId: string) {
    await api.deleteIncomingWebhook(endpointId);
    refresh();
  }

  return (
    <div className="settings-section">
      <div className="settings-section-header">
        <h3>Incoming webhooks</h3>
        <button type="button" onClick={() => setShowCreate(true)}>
          + Create endpoint
        </button>
      </div>
      <p className="nova-hint">A unique URL that creates a record when posted to - no auth header needed, for tools that can only POST to a plain URL.</p>
      {error && <p className="error">{error}</p>}
      {justCreated && (
        <div className="secret-reveal">
          <strong>URL - copy this now, it won't be shown again:</strong>
          <code>{justCreated.url}</code>
        </div>
      )}
      <table>
        <thead>
          <tr>
            <th>Label</th>
            <th>Object type</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {endpoints.map((e) => (
            <tr key={e.id}>
              <td>{e.label}</td>
              <td>{e.objectType.label}</td>
              <td>{e.isActive ? "active" : "disabled"}</td>
              <td className="settings-table-actions">
                <button type="button" className="btn-danger-link" onClick={() => remove(e.id)}>
                  Delete
                </button>
              </td>
            </tr>
          ))}
          {endpoints.length === 0 && (
            <tr>
              <td colSpan={4}>No incoming webhooks yet.</td>
            </tr>
          )}
        </tbody>
      </table>

      {showCreate && (
        <SlideOver title="New incoming webhook" onClose={() => setShowCreate(false)}>
          <form className="inline-form" onSubmit={create}>
            <select value={objectTypeName} onChange={(e) => setObjectTypeName(e.target.value)} required>
              <option value="">Object type...</option>
              {objectTypes.map((t) => (
                <option key={t.id} value={t.name}>
                  {t.label}
                </option>
              ))}
            </select>
            <input placeholder="Label (e.g. Typeform leads)" value={label} onChange={(e) => setLabel(e.target.value)} required />
            <button type="submit" disabled={!objectTypeName}>
              Create endpoint
            </button>
          </form>
        </SlideOver>
      )}
    </div>
  );
}
