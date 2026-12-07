import { useEffect, useState } from "react";
import { api, CAMPAIGN_ASSET_KINDS, type AttachableAssetDto, type CampaignAssetDto, type CampaignAssetType } from "./api.js";

const ASSET_TYPE_LABEL: Record<CampaignAssetType, string> = {
  email_blast: "Email",
  landing_page: "Landing page",
  blog_post: "Blog post",
  lead_form: "Form",
  social_post: "Social post",
};

/**
 * HubSpot-style "assets on this campaign" view (added 2026-12-07, see
 * docs/ARCHITECTURE.md -> "Campaign lifecycle + unified assets view") -
 * mounted unconditionally on every record's detail page, same pattern as
 * SlaCountdown.tsx/SmsThread.tsx, and self-hides for every object type
 * except "campaign" rather than ObjectWorkspace.tsx branching on it.
 */
export function CampaignAssets({ objectType, recordId }: { objectType: string; recordId: string }) {
  const [assets, setAssets] = useState<CampaignAssetDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerType, setPickerType] = useState<CampaignAssetType>("email_blast");
  const [pickerOptions, setPickerOptions] = useState<AttachableAssetDto[] | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const isCampaign = objectType === "campaign";

  useEffect(() => {
    if (!isCampaign) return;
    let cancelled = false;
    api
      .getCampaignAssets(objectType, recordId)
      .then((result) => {
        if (!cancelled) setAssets(result);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load campaign assets");
      });
    return () => {
      cancelled = true;
    };
  }, [isCampaign, objectType, recordId, refreshKey]);

  useEffect(() => {
    if (!pickerOpen) return;
    setPickerOptions(null);
    api
      .listAttachableCampaignAssets(pickerType)
      .then(setPickerOptions)
      .catch(() => setPickerOptions([]));
  }, [pickerOpen, pickerType]);

  if (!isCampaign) return null;

  async function attach(assetId: string) {
    try {
      await api.attachCampaignAsset(objectType, recordId, { assetType: pickerType, assetId });
      setPickerOpen(false);
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to attach asset");
    }
  }

  async function detach(assetType: CampaignAssetType, assetId: string) {
    try {
      await api.detachCampaignAsset(objectType, recordId, assetType, assetId);
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to detach asset");
    }
  }

  const grouped = new Map<CampaignAssetType, CampaignAssetDto[]>();
  for (const asset of assets ?? []) {
    const bucket = grouped.get(asset.assetType) ?? [];
    bucket.push(asset);
    grouped.set(asset.assetType, bucket);
  }

  return (
    <div className="campaign-assets">
      <div className="campaign-assets-header">
        <h3>Assets</h3>
        <button type="button" onClick={() => setPickerOpen((v) => !v)}>
          {pickerOpen ? "Cancel" : "Attach asset"}
        </button>
      </div>
      {error && <p className="error">{error}</p>}

      {pickerOpen && (
        <div className="campaign-assets-picker">
          <select value={pickerType} onChange={(e) => setPickerType(e.target.value as CampaignAssetType)}>
            {CAMPAIGN_ASSET_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {ASSET_TYPE_LABEL[kind]}
              </option>
            ))}
          </select>
          {pickerOptions === null && <p className="nova-hint">Loading...</p>}
          {pickerOptions !== null && pickerOptions.length === 0 && <p className="nova-hint">None found.</p>}
          {pickerOptions !== null && pickerOptions.length > 0 && (
            <ul className="campaign-assets-picker-list">
              {pickerOptions.map((option) => (
                <li key={option.id}>
                  <span>{option.label}</span>
                  {option.campaignId === recordId ? (
                    <span className="nova-hint">Already attached</span>
                  ) : (
                    <button type="button" onClick={() => attach(option.id)}>
                      {option.campaignId ? "Move here" : "Attach"}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {assets === null && <p className="nova-hint">Loading assets...</p>}
      {assets !== null && assets.length === 0 && !pickerOpen && <p className="nova-hint">No assets attached yet.</p>}

      {Array.from(grouped.entries()).map(([assetType, items]) => (
        <div key={assetType} className="campaign-assets-group">
          <h4>{ASSET_TYPE_LABEL[assetType]}</h4>
          <ul>
            {items.map((item) => (
              <li key={item.id}>
                <span>{item.label}</span>
                <span className="nova-hint">{item.status}</span>
                <button type="button" onClick={() => detach(item.assetType, item.id)}>
                  Detach
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
