import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, type CrmRecordDto, type TargetAccountDetailDto, type TargetAccountSummaryDto } from "./api.js";
import { formatMoney } from "./money.js";

const TIERS = ["Tier 1", "Tier 2", "Tier 3"];
const BUYING_COMMITTEE_ROLES = ["Decision Maker", "Economic Buyer", "Champion", "Influencer", "Blocker", "End User"];

export function TargetAccounts() {
  const { companyId } = useParams<{ companyId?: string }>();
  return companyId ? <TargetAccountDetail companyId={companyId} /> : <TargetAccountList />;
}

function TargetAccountList() {
  const navigate = useNavigate();
  const [accounts, setAccounts] = useState<TargetAccountSummaryDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [companyOptions, setCompanyOptions] = useState<CrmRecordDto[]>([]);
  const [pickedCompanyId, setPickedCompanyId] = useState("");
  const [pickedTier, setPickedTier] = useState(TIERS[0]);
  const [baseCurrency, setBaseCurrency] = useState("USD");

  async function refresh() {
    try {
      setAccounts(await api.listTargetAccounts());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load target accounts");
    }
  }

  useEffect(() => {
    refresh();
    api
      .listRecords("company")
      .then(setCompanyOptions)
      .catch(() => setCompanyOptions([]));
    api
      .getBaseCurrency()
      .then((r) => setBaseCurrency(r.code))
      .catch(() => setBaseCurrency("USD"));
  }, []);

  const existingIds = new Set(accounts.map((a) => a.companyId));
  const pickableCompanies = companyOptions.filter((c) => !existingIds.has(c.id));

  async function addTargetAccount(e: FormEvent) {
    e.preventDefault();
    if (!pickedCompanyId) return;
    try {
      await api.updateRecord("company", pickedCompanyId, { is_target_account: "true", target_account_tier: pickedTier });
      setPickedCompanyId("");
      setError(null);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add target account");
    }
  }

  async function removeTargetAccount(companyId: string) {
    if (!window.confirm("Remove this company from target accounts?")) return;
    try {
      await api.updateRecord("company", companyId, { is_target_account: "false" });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove target account");
    }
  }

  return (
    <section>
      <h2>Target accounts</h2>
      <p>Mark strategic companies as target accounts to track their buying committee and open deal activity in one place.</p>
      <form className="inline-form" onSubmit={addTargetAccount}>
        <select value={pickedCompanyId} onChange={(e) => setPickedCompanyId(e.target.value)}>
          <option value="">Pick a company...</option>
          {pickableCompanies.map((c) => (
            <option key={c.id} value={c.id}>
              {(c.properties.name as string) ?? c.primaryLabel ?? c.id}
            </option>
          ))}
        </select>
        <select value={pickedTier} onChange={(e) => setPickedTier(e.target.value)}>
          {TIERS.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <button type="submit" disabled={!pickedCompanyId}>
          Add target account
        </button>
      </form>
      {error && <p className="error">{error}</p>}
      <table>
        <thead>
          <tr>
            <th>Company</th>
            <th>Tier</th>
            <th>Open deals</th>
            <th>Open deal value</th>
            <th>Buying committee</th>
            <th>Last activity</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {accounts.map((a) => (
            <tr key={a.companyId} className="clickable-row" onClick={() => navigate(`/target-accounts/${a.companyId}`)}>
              <td>{a.name}</td>
              <td>{a.tier && <span className="status-pill status-pill-0">{a.tier}</span>}</td>
              <td>{a.openDealCount}</td>
              <td>{formatMoney(a.openDealValue, baseCurrency)}</td>
              <td>{a.buyingCommitteeSize}</td>
              <td>{new Date(a.lastActivityAt).toLocaleString()}</td>
              <td>
                <button
                  type="button"
                  className="danger-button"
                  onClick={(e) => {
                    e.stopPropagation();
                    removeTargetAccount(a.companyId);
                  }}
                >
                  Remove
                </button>
              </td>
            </tr>
          ))}
          {accounts.length === 0 && (
            <tr>
              <td colSpan={7}>
                <div className="empty-state">
                  <span className="empty-state-icon" aria-hidden="true">
                    {"\u{1F3AF}"}
                  </span>
                  No target accounts yet - add a company above to start tracking it.
                </div>
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}

function TargetAccountDetail({ companyId }: { companyId: string }) {
  const navigate = useNavigate();
  const [detail, setDetail] = useState<TargetAccountDetailDto | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [contactOptions, setContactOptions] = useState<CrmRecordDto[]>([]);
  const [pickedContactId, setPickedContactId] = useState("");
  const [role, setRole] = useState("");

  async function load() {
    try {
      setDetail(await api.getTargetAccountDetail(companyId));
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Failed to load target account");
    }
  }

  useEffect(() => {
    load();
    api
      .listRecords("contact")
      .then(setContactOptions)
      .catch(() => setContactOptions([]));
    setPickedContactId("");
    setRole("");
    setActionError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  async function addToBuyingCommittee(e: FormEvent) {
    e.preventDefault();
    if (!pickedContactId || !role) return;
    try {
      await api.createAssociation({
        fromRecordId: companyId,
        toRecordId: pickedContactId,
        fromObjectType: "company",
        toObjectType: "contact",
        label: role,
      });
      setPickedContactId("");
      setRole("");
      setActionError(null);
      await load();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to add buying committee member");
    }
  }

  async function removeFromTargetAccounts() {
    if (!window.confirm("Remove this company from target accounts?")) return;
    try {
      await api.updateRecord("company", companyId, { is_target_account: "false" });
      navigate("/target-accounts");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to remove target account");
    }
  }

  if (loadError) return <p className="error">{loadError}</p>;
  if (!detail) return <p>Loading...</p>;

  return (
    <section>
      <button type="button" onClick={() => navigate("/target-accounts")}>
        &larr; Back to target accounts
      </button>
      <h2>
        {detail.name} {detail.tier && <span className="status-pill status-pill-0">{detail.tier}</span>}
      </h2>
      {actionError && <p className="error">{actionError}</p>}
      <p>
        <Link to={`/objects/company/${detail.companyId}`}>View full company record</Link>
      </p>
      <button type="button" className="danger-button" onClick={removeFromTargetAccounts}>
        Remove from target accounts
      </button>

      <h3>Buying committee</h3>
      <ul className="association-list">
        {detail.buyingCommittee.map((m) => (
          <li key={m.recordId}>
            <span className="association-label">{m.role}</span>
            <Link to={`/objects/contact/${m.recordId}`}>{m.name}</Link>
          </li>
        ))}
        {detail.buyingCommittee.length === 0 && <li>No buying committee members yet.</li>}
      </ul>
      <form className="inline-form" onSubmit={addToBuyingCommittee}>
        <select value={pickedContactId} onChange={(e) => setPickedContactId(e.target.value)}>
          <option value="">Pick a contact...</option>
          {contactOptions.map((c) => (
            <option key={c.id} value={c.id}>
              {[c.properties.first_name, c.properties.last_name].filter(Boolean).join(" ") || c.primaryLabel || c.id}
            </option>
          ))}
        </select>
        <input list="buying-committee-roles" placeholder="Role (e.g. Decision Maker)" value={role} onChange={(e) => setRole(e.target.value)} />
        <datalist id="buying-committee-roles">
          {BUYING_COMMITTEE_ROLES.map((r) => (
            <option key={r} value={r} />
          ))}
        </datalist>
        <button type="submit" disabled={!pickedContactId || !role}>
          Add to buying committee
        </button>
      </form>

      <h3>Deals</h3>
      <ul className="association-list">
        {detail.deals.map((d) => (
          <li key={d.recordId}>
            <span className={d.isClosed ? "status-pill status-pill-1" : "status-pill status-pill-4"}>{d.isClosed ? "Closed" : "Open"}</span>
            <Link to={`/objects/deal/${d.recordId}`}>{d.name}</Link>
            {d.amount !== null && <span> - {formatMoney(d.amount, d.currency)}</span>}
          </li>
        ))}
        {detail.deals.length === 0 && <li>No deals associated yet.</li>}
      </ul>
    </section>
  );
}
