import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type CompanyHierarchyDto, type CrmRecordDto } from "./api.js";

/**
 * HubSpot-style company parent/child hierarchy (added 2026-12-09, see
 * docs/ARCHITECTURE.md -> "Company parent/child hierarchy") - mounted
 * unconditionally on every record's detail page, same pattern as
 * SlaCountdown.tsx/CampaignAssets.tsx, and self-hides for every object
 * type except "company".
 */
export function CompanyHierarchy({ objectType, recordId }: { objectType: string; recordId: string }) {
  const [hierarchy, setHierarchy] = useState<CompanyHierarchyDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [options, setOptions] = useState<CrmRecordDto[]>([]);
  const [pickedId, setPickedId] = useState("");

  const isCompany = objectType === "company";

  async function load() {
    if (!isCompany) return;
    try {
      setHierarchy(await api.getCompanyHierarchy(recordId));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load company hierarchy");
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCompany, recordId]);

  async function openPicker() {
    setPicking(true);
    setError(null);
    try {
      const all = await api.listRecords("company");
      setOptions(all.filter((c) => c.id !== recordId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load companies");
    }
  }

  async function saveParent() {
    if (!pickedId) return;
    try {
      await api.setCompanyParent(recordId, pickedId);
      setPicking(false);
      setPickedId("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to set parent company");
    }
  }

  async function clearParent() {
    try {
      await api.setCompanyParent(recordId, null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove parent company");
    }
  }

  if (!isCompany) return null;

  return (
    <div className="company-hierarchy">
      <div className="company-hierarchy-header">
        <h3>Company hierarchy</h3>
        <button type="button" onClick={() => (picking ? setPicking(false) : openPicker())}>
          {picking ? "Cancel" : "Set parent company"}
        </button>
      </div>

      {error && <p className="error">{error}</p>}

      {picking && (
        <div className="inline-form">
          <select value={pickedId} onChange={(e) => setPickedId(e.target.value)}>
            <option value="">Select a company...</option>
            {options.map((c) => (
              <option key={c.id} value={c.id}>
                {c.primaryLabel ?? c.id}
              </option>
            ))}
          </select>
          <button type="button" onClick={saveParent} disabled={!pickedId}>
            Save
          </button>
        </div>
      )}

      {hierarchy === null ? (
        <p className="nova-hint">Loading...</p>
      ) : (
        <>
          {hierarchy.ancestors.length > 0 && (
            <p className="company-hierarchy-breadcrumb">
              {hierarchy.ancestors.map((a, i) => (
                <span key={a.id}>
                  {i > 0 && " > "}
                  <Link to={`/objects/company/${a.id}`}>{a.primaryLabel ?? a.id}</Link>
                </span>
              ))}
              {" > "}
              <strong>This company</strong>
              <button type="button" className="company-hierarchy-clear" onClick={clearParent}>
                Remove parent
              </button>
            </p>
          )}

          <h4>Child companies ({hierarchy.children.length})</h4>
          {hierarchy.children.length === 0 ? (
            <p className="nova-hint">No child companies yet.</p>
          ) : (
            <ul className="company-hierarchy-children">
              {hierarchy.children.map((c) => (
                <li key={c.id}>
                  <Link to={`/objects/company/${c.id}`}>{c.primaryLabel ?? c.id}</Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
