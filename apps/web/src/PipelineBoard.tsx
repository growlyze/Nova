import { useEffect, useState } from "react";
import {
  api,
  type CrmRecordDto,
  type PipelineDto,
  type PipelineReportDto,
  type PipelineStageDto,
  type PropertyDefinitionDto,
} from "./api.js";
import { formatMoney } from "./money.js";

const DEFAULT_STAGES: Array<{ name: string; isClosedWon?: boolean; isClosedLost?: boolean }> = [
  { name: "New" },
  { name: "In progress" },
  { name: "Won", isClosedWon: true },
  { name: "Lost", isClosedLost: true },
];

// Deal-rot staleness badge thresholds (added 2026-12-07, see
// docs/ARCHITECTURE.md -> "Deal-rot staleness badge") - a card with no
// real activity in this many days gets a badge, amber first then red.
// Open-ended HubSpot customer pain point this app can show for free since
// getLastActivityTimestamps/getRecordTimeline already exist.
const STALE_AMBER_DAYS = 7;
const STALE_RED_DAYS = 14;

function daysSince(date: Date): number {
  return Math.floor((Date.now() - date.getTime()) / 86_400_000);
}

export function PipelineBoard() {
  const [pipeline, setPipeline] = useState<PipelineDto | null>(null);
  const [deals, setDeals] = useState<CrmRecordDto[]>([]);
  const [report, setReport] = useState<PipelineReportDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dealName, setDealName] = useState("");
  const [dealAmount, setDealAmount] = useState("");
  const [dealCurrency, setDealCurrency] = useState("");
  const [currencies, setCurrencies] = useState<CrmRecordDto[]>([]);
  const [baseCurrency, setBaseCurrency] = useState("USD");
  const [draggingDealId, setDraggingDealId] = useState<string | null>(null);
  // recordId -> last activity, or null if there's genuinely none yet (not
  // "not loaded" - that's represented by the key being absent).
  const [lastActivity, setLastActivity] = useState<Record<string, string | null>>({});
  const [dealProperties, setDealProperties] = useState<PropertyDefinitionDto[]>([]);
  const [editingStageId, setEditingStageId] = useState<string | null>(null);

  async function load() {
    try {
      const pipelines = await api.listPipelines("deal");
      const current = pipelines.find((p) => p.isDefault) ?? pipelines[0] ?? null;
      setPipeline(current);
      const records = await api.listRecords("deal");
      setDeals(records);
      setError(null);
      if (current) {
        // Non-fatal if this fails (e.g. "amount" isn't numeric on every
        // deal yet) - the board itself doesn't depend on it.
        api.getPipelineReport(current.id).then(setReport).catch(() => setReport(null));
      }
      if (records.length > 0) {
        // Non-fatal, same reasoning as the pipeline report above - the
        // staleness badge is a bonus, not something the board depends on.
        api
          .getLastActivityTimestamps(records.map((d) => d.id))
          .then(setLastActivity)
          .catch(() => setLastActivity({}));
      } else {
        setLastActivity({});
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load pipeline");
    }
  }

  useEffect(() => {
    load();
    api.listRecords("currency").then(setCurrencies).catch(() => setCurrencies([]));
    api
      .getBaseCurrency()
      .then((r) => setBaseCurrency(r.code))
      .catch(() => setBaseCurrency("USD"));
    api
      .listObjectTypes()
      .then((types) => setDealProperties(types.find((t) => t.name === "deal")?.properties ?? []))
      .catch(() => setDealProperties([]));
  }, []);

  async function createDefaultPipeline() {
    setBusy(true);
    try {
      const created = await api.createPipeline("deal", "Sales Pipeline");
      for (let i = 0; i < DEFAULT_STAGES.length; i++) {
        await api.addStage(created.id, { ...DEFAULT_STAGES[i], order: i });
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create pipeline");
    } finally {
      setBusy(false);
    }
  }

  async function createDeal(e: React.FormEvent) {
    e.preventDefault();
    if (!pipeline) return;
    const firstStage = pipeline.stages[0];
    try {
      await api.createRecord("deal", {
        name: dealName,
        amount: dealAmount ? Number(dealAmount) : undefined,
        currency: dealCurrency || undefined,
        pipeline_id: pipeline.id,
        stage_id: firstStage?.id,
      });
      setDealName("");
      setDealAmount("");
      setDealCurrency("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create deal");
    }
  }

  async function moveDeal(dealId: string, stageId: string) {
    try {
      await api.moveRecordToStage("deal", dealId, stageId);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to move deal");
    }
  }

  async function saveRequiredProperties(stageId: string, requiredProperties: string[], isCreateStage: boolean) {
    try {
      await api.updateStageRequiredProperties(stageId, requiredProperties.length > 0 ? requiredProperties : null);
      await api.updateStageIsCreateStage(stageId, isCreateStage);
      setEditingStageId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update required fields");
    }
  }

  if (!pipeline) {
    return (
      <section>
        <h2>Deals pipeline</h2>
        {error && <p className="error">{error}</p>}
        <button onClick={createDefaultPipeline} disabled={busy}>
          {busy ? "Creating..." : "Create default pipeline"}
        </button>
      </section>
    );
  }

  return (
    <section>
      <h2>Deals pipeline - {pipeline.name}</h2>
      {error && <p className="error">{error}</p>}
      {report && (
        <p className="pipeline-report">
          {report.totalCount} deals · {formatMoney(report.totalValue, baseCurrency)} total ·{" "}
          {formatMoney(Math.round(report.totalWeightedValue), baseCurrency)} weighted (by stage probability)
          {currencies.length > 0 && ` - converted to ${baseCurrency}`}
        </p>
      )}
      <form onSubmit={createDeal} className="inline-form">
        <input placeholder="Deal name" value={dealName} onChange={(e) => setDealName(e.target.value)} required />
        <input placeholder="Amount" type="number" value={dealAmount} onChange={(e) => setDealAmount(e.target.value)} />
        {currencies.length > 0 && (
          <select value={dealCurrency} onChange={(e) => setDealCurrency(e.target.value)}>
            <option value="">Currency: {baseCurrency} (default)</option>
            {currencies.map((c) => (
              <option key={c.id} value={String(c.properties.code ?? "")}>
                {String(c.properties.code ?? "")}
              </option>
            ))}
          </select>
        )}
        <button type="submit">Add deal</button>
      </form>
      <div className="pipeline-board">
        {pipeline.stages.map((stage) => {
          const stageReport = report?.stages.find((s) => s.stageId === stage.id);
          return (
            <div
              className="pipeline-column"
              key={stage.id}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const dealId = e.dataTransfer.getData("text/plain") || draggingDealId;
                if (dealId) moveDeal(dealId, stage.id);
                setDraggingDealId(null);
              }}
            >
              <h3>
                {stage.name}
                {stageReport && <span className="pipeline-column-count"> ({stageReport.count})</span>}
                <button
                  type="button"
                  className="pipeline-column-settings"
                  title="Required fields for this stage"
                  onClick={() => setEditingStageId(editingStageId === stage.id ? null : stage.id)}
                >
                  ⚙
                </button>
              </h3>
              {editingStageId === stage.id && (
                <StageRequiredPropertiesEditor
                  stage={stage}
                  properties={dealProperties}
                  onSave={(names, isCreateStage) => saveRequiredProperties(stage.id, names, isCreateStage)}
                  onCancel={() => setEditingStageId(null)}
                />
              )}
              {deals
                .filter((d) => d.properties.stage_id === stage.id)
                .map((deal) => (
                  <div
                    className="pipeline-card"
                    key={deal.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData("text/plain", deal.id);
                      setDraggingDealId(deal.id);
                    }}
                    onDragEnd={() => setDraggingDealId(null)}
                  >
                    <strong>{String(deal.properties.name ?? "Untitled")}</strong>
                    {deal.properties.amount != null && (
                      <div>{formatMoney(Number(deal.properties.amount), String(deal.properties.currency ?? baseCurrency))}</div>
                    )}
                    {!stage.isClosedWon && !stage.isClosedLost && <StalenessBadge deal={deal} lastActivity={lastActivity} />}
                    <select value={stage.id} onChange={(e) => moveDeal(deal.id, e.target.value)}>
                      {pipeline.stages.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/**
 * Required properties / stage-gating (added 2026-12-14, see
 * docs/ARCHITECTURE.md -> "Required properties per pipeline stage") - a
 * multi-select of the deal object type's own properties, since the gate can
 * only reference fields that already exist on the record.
 */
function StageRequiredPropertiesEditor({
  stage,
  properties,
  onSave,
  onCancel,
}: {
  stage: PipelineStageDto;
  properties: PropertyDefinitionDto[];
  onSave: (names: string[], isCreateStage: boolean) => void;
  onCancel: () => void;
}) {
  const [selected, setSelected] = useState<string[]>(stage.requiredProperties ?? []);
  const [isCreateStage, setIsCreateStage] = useState(stage.isCreateStage);

  function toggle(name: string) {
    setSelected((prev) => (prev.includes(name) ? prev.filter((n) => n !== name) : [...prev, name]));
  }

  return (
    <div className="pipeline-stage-settings">
      <p className="nova-hint">Require these fields before a deal can move into "{stage.name}":</p>
      <div className="pipeline-stage-settings-list">
        {properties.map((p) => (
          <label key={p.name}>
            <input type="checkbox" checked={selected.includes(p.name)} onChange={() => toggle(p.name)} />
            {p.label}
          </label>
        ))}
      </div>
      <label className="pipeline-stage-settings-create-toggle">
        <input type="checkbox" checked={isCreateStage} onChange={(e) => setIsCreateStage(e.target.checked)} />
        Deals can be created directly into this stage
      </label>
      <div className="inline-form">
        <button type="button" onClick={() => onSave(selected, isCreateStage)}>
          Save
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/**
 * HubSpot doesn't surface this well natively - a glance-able "this deal has
 * gone quiet" signal right on the board, reusing getLastActivityTimestamps
 * (added 2026-12-07, see docs/ARCHITECTURE.md -> "Deal-rot staleness
 * badge"). Falls back to the record's own `createdAt` when there's no
 * logged activity at all yet (a brand-new deal with zero notes/calls/
 * emails) rather than treating "no data" as "infinitely stale".
 */
function StalenessBadge({ deal, lastActivity }: { deal: CrmRecordDto; lastActivity: Record<string, string | null> }) {
  // Key absent entirely = still loading (or the fetch failed) - say nothing
  // rather than guess. Key present but null = loaded, genuinely no activity.
  if (!(deal.id in lastActivity)) return null;
  const raw = lastActivity[deal.id];
  const anchor = raw ? new Date(raw) : new Date(deal.createdAt);
  const days = daysSince(anchor);
  if (days < STALE_AMBER_DAYS) return null;
  const level = days >= STALE_RED_DAYS ? "red" : "amber";
  return (
    <span className={`staleness-badge staleness-badge-${level}`} title={`No activity in ${days} days`}>
      ⚠ {days}d inactive
    </span>
  );
}
