import { useEffect, useState, type FormEvent } from "react";
import {
  api,
  type AttributionRowDto,
  type CampaignAttributionDto,
  type CommunicationsAnalyticsDto,
  type DealSplitAttributionRowDto,
  type EmailHealthReportDto,
  type ForecastByCategoryReportDto,
  type ForecastByOwnerReportDto,
  type ForecastReconciliationReportDto,
  type ForecastReportDto,
  type MrrByMonthReportDto,
  type ObjectTypeDto,
  type PipelineDto,
  type PropertyBreakdownDto,
  type ReportOverviewRowDto,
  type SavedReportDto,
  type TeamDto,
} from "./api.js";
import { BreakdownChart } from "./Charts.js";
import { formatMoney } from "./money.js";

const ATTRIBUTION_MODELS = ["first_touch", "last_touch", "linear"] as const;

/** Every total here (attribution, forecast) is already converted
 * server-side to the tenant's base currency (reportsService.ts/
 * pipelinesService.ts) - this just fetches the code to label it with. */
function useBaseCurrency(): string {
  const [code, setCode] = useState("USD");
  useEffect(() => {
    api
      .getBaseCurrency()
      .then((r) => setCode(r.code))
      .catch(() => setCode("USD"));
  }, []);
  return code;
}

/**
 * Communications analytics (added 2026-12-05, see docs/ARCHITECTURE.md ->
 * "Communications analytics") - the same kind of channel-level reporting
 * HubSpot shows for email (open/click rate), extended to Calls and SMS.
 * Own fetch/loading/error state, same self-contained-section pattern as
 * MultiTouchAttributionSection/ForecastSection below.
 */
function CommunicationsAnalyticsSection() {
  const [data, setData] = useState<CommunicationsAnalyticsDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getCommunicationsAnalytics()
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load communications analytics"));
  }, []);

  if (error) return <p className="error">{error}</p>;
  if (!data) return null;

  const hasAnyActivity = data.email.attempted > 0 || data.calls.total > 0 || data.sms.attempted > 0;
  if (!hasAnyActivity) {
    return (
      <>
        <h3>Communications</h3>
        <p className="nova-hint">No emails, calls, or texts yet - channel analytics will show up here once you start sending.</p>
      </>
    );
  }

  return (
    <>
      <h3>Communications</h3>

      <h4>Email</h4>
      {data.email.attempted === 0 ? (
        <p className="nova-hint">No emails sent yet.</p>
      ) : (
        <>
          <div className="report-stat-row">
            <div className="report-stat-tile">
              <div className="report-stat-value">{data.email.openRatePct.toFixed(1)}%</div>
              <div className="report-stat-label">Open rate</div>
              <div className="report-stat-sub">{data.email.attempted} sent</div>
            </div>
            <div className="report-stat-tile">
              <div className="report-stat-value">{data.email.clickRatePct.toFixed(1)}%</div>
              <div className="report-stat-label">Click rate</div>
            </div>
            <div className="report-stat-tile">
              <div className="report-stat-value">{data.email.failedRatePct.toFixed(1)}%</div>
              <div className="report-stat-label">Failed/suppressed</div>
            </div>
          </div>
          <BreakdownChart breakdown={data.email.weeklyTrend} chartType="LINE" />
        </>
      )}

      <h4>Calls</h4>
      {data.calls.total === 0 ? (
        <p className="nova-hint">No calls yet.</p>
      ) : (
        <>
          <div className="report-stat-row">
            <div className="report-stat-tile">
              <div className="report-stat-value">{data.calls.connectRatePct.toFixed(1)}%</div>
              <div className="report-stat-label">Connect rate</div>
              <div className="report-stat-sub">{data.calls.outboundCount} outbound · {data.calls.inboundCount} inbound</div>
            </div>
            <div className="report-stat-tile">
              <div className="report-stat-value">{data.calls.noAnswerRatePct.toFixed(1)}%</div>
              <div className="report-stat-label">No-answer rate</div>
            </div>
            <div className="report-stat-tile">
              <div className="report-stat-value">{data.calls.avgDurationSeconds}s</div>
              <div className="report-stat-label">Avg. duration</div>
            </div>
          </div>
          <BreakdownChart breakdown={data.calls.weeklyTrend} chartType="LINE" />
        </>
      )}

      <h4>SMS</h4>
      {data.sms.attempted === 0 && data.sms.totalReceived === 0 ? (
        <p className="nova-hint">No texts yet.</p>
      ) : (
        <>
          <div className="report-stat-row">
            <div className="report-stat-tile">
              <div className="report-stat-value">{data.sms.deliveredRatePct.toFixed(1)}%</div>
              <div className="report-stat-label">Delivered rate</div>
              <div className="report-stat-sub">{data.sms.attempted} sent</div>
            </div>
            <div className="report-stat-tile">
              <div className="report-stat-value">{data.sms.failedRatePct.toFixed(1)}%</div>
              <div className="report-stat-label">Failed/undelivered</div>
            </div>
            <div className="report-stat-tile">
              <div className="report-stat-value">{data.sms.totalReceived}</div>
              <div className="report-stat-label">Replies received</div>
            </div>
            <div className="report-stat-tile">
              <div className="report-stat-value">{data.sms.currentOptOuts}</div>
              <div className="report-stat-label">Currently opted out</div>
            </div>
          </div>
          <BreakdownChart breakdown={data.sms.weeklyTrend} chartType="LINE" />
        </>
      )}
    </>
  );
}

/**
 * Bounce/complaint-rate health dashboard (added 2026-12-18, see
 * docs/ARCHITECTURE.md -> "Bounce/complaint-rate health dashboard") -
 * surfaces the same per-list/per-blast breakdown HubSpot's own
 * account-wide-only suspension warning never gives a tenant. Own
 * fetch/loading/error state, same self-contained-section pattern as
 * CommunicationsAnalyticsSection above.
 */
function EmailHealthSection() {
  const [data, setData] = useState<EmailHealthReportDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getEmailHealthReport()
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load email health"));
  }, []);

  if (error) return <p className="error">{error}</p>;
  if (!data) return null;

  if (data.blasts.length === 0) {
    return (
      <>
        <h3>Email health</h3>
        <p className="nova-hint">No sent email blasts yet - bounce/complaint rates will show up here once you send one.</p>
      </>
    );
  }

  return (
    <>
      <h3>Email health</h3>
      <p className="nova-hint">
        Bounce/complaint rate among recipients each blast or list actually sent to, based on addresses later marked
        "bounced"/"complained" (manually, or via the bounce webhook under Settings).
      </p>

      <h4>By list</h4>
      <table>
        <thead>
          <tr>
            <th>List</th>
            <th>Recipients</th>
            <th>Bounce rate</th>
            <th>Complaint rate</th>
          </tr>
        </thead>
        <tbody>
          {data.byList.map((l) => (
            <tr key={l.listId}>
              <td>{l.listName}</td>
              <td>{l.recipientCount}</td>
              <td>
                {l.bounceRatePct.toFixed(1)}% ({l.bouncedCount})
              </td>
              <td>
                {l.complaintRatePct.toFixed(1)}% ({l.complainedCount})
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <h4>By blast</h4>
      <table>
        <thead>
          <tr>
            <th>Blast</th>
            <th>List</th>
            <th>Recipients</th>
            <th>Bounce rate</th>
            <th>Complaint rate</th>
          </tr>
        </thead>
        <tbody>
          {data.blasts.map((b) => (
            <tr key={b.blastId}>
              <td>{b.blastName}</td>
              <td>{b.listName}</td>
              <td>{b.recipientCount}</td>
              <td>
                {b.bounceRatePct.toFixed(1)}% ({b.bouncedCount})
              </td>
              <td>
                {b.complaintRatePct.toFixed(1)}% ({b.complainedCount})
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function MultiTouchAttributionSection() {
  const [model, setModel] = useState<(typeof ATTRIBUTION_MODELS)[number]>("linear");
  const [rows, setRows] = useState<AttributionRowDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const baseCurrency = useBaseCurrency();

  useEffect(() => {
    api
      .getAttribution(model)
      .then(setRows)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load attribution"));
  }, [model]);

  return (
    <>
      <h3>Multi-touch attribution</h3>
      <p className="nova-hint">Splits each deal's value across every campaign that touched it, under the chosen model.</p>
      <select value={model} onChange={(e) => setModel(e.target.value as (typeof ATTRIBUTION_MODELS)[number])}>
        {ATTRIBUTION_MODELS.map((m) => (
          <option key={m} value={m}>
            {m.replace("_", " ")}
          </option>
        ))}
      </select>
      {error && <p className="error">{error}</p>}
      {rows && (
        <table>
          <thead>
            <tr>
              <th>Campaign</th>
              <th>Attributed deals</th>
              <th>Attributed value</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.campaignId}>
                <td>{r.campaignName}</td>
                <td>{r.dealCount}</td>
                <td>{formatMoney(r.totalValue, baseCurrency)}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={3}>No deals with campaign touches yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      )}
    </>
  );
}

function RepSplitAttributionSection() {
  const [rows, setRows] = useState<DealSplitAttributionRowDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const baseCurrency = useBaseCurrency();

  useEffect(() => {
    api
      .getDealSplitAttribution()
      .then(setRows)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load split attribution"));
  }, []);

  if (rows !== null && rows.length === 0) return null;

  return (
    <>
      <h3>Revenue by rep (deal splits)</h3>
      <p className="nova-hint">Each rep's credited share of deal amounts, from deal splits.</p>
      {error && <p className="error">{error}</p>}
      {rows && (
        <table>
          <thead>
            <tr>
              <th>Rep</th>
              <th>Splits</th>
              <th>Credited value</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.repUserId}>
                <td>{r.repName}</td>
                <td>{r.dealCount}</td>
                <td>{formatMoney(r.totalValue, baseCurrency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

const FORECAST_CATEGORY_LABELS: Record<string, string> = {
  pipeline: "Pipeline",
  best_case: "Best case",
  most_likely: "Most likely",
  commit: "Commit",
  not_set: "Not set",
};

function ForecastSection() {
  const [pipelines, setPipelines] = useState<PipelineDto[]>([]);
  const [pipelineId, setPipelineId] = useState("");
  const [forecast, setForecast] = useState<ForecastReportDto | null>(null);
  const [byCategory, setByCategory] = useState<ForecastByCategoryReportDto | null>(null);
  const [mrr, setMrr] = useState<MrrByMonthReportDto | null>(null);
  const [teams, setTeams] = useState<TeamDto[]>([]);
  const [teamId, setTeamId] = useState("");
  const [byOwner, setByOwner] = useState<ForecastByOwnerReportDto | null>(null);
  const [reconciliation, setReconciliation] = useState<ForecastReconciliationReportDto | null>(null);
  const [dealDateProperties, setDealDateProperties] = useState<{ name: string; label: string }[]>([]);
  const [dateProperty, setDateProperty] = useState("close_date");
  const [error, setError] = useState<string | null>(null);
  const baseCurrency = useBaseCurrency();

  useEffect(() => {
    api
      .listPipelines("deal")
      .then((result) => {
        setPipelines(result);
        const def = result.find((p) => p.isDefault) ?? result[0];
        if (def) setPipelineId(def.id);
      })
      .catch(() => setPipelines([]));
    api
      .listTeams()
      .then((result) => {
        setTeams(result);
        if (result[0]) setTeamId(result[0].id);
      })
      .catch(() => setTeams([]));
    // Which Deal property to bucket the forecast report by - defaults to
    // close_date, but any DATE property works (added 2026-12-18, fixes a
    // HubSpot limitation confirmed by HubSpot's own support staff: the
    // real forecast report can only bucket by close date).
    api
      .listObjectTypes()
      .then((types) => {
        const deal = types.find((t) => t.name === "deal");
        const dateProps = (deal?.properties ?? []).filter((p) => p.fieldType === "DATE" || p.fieldType === "DATETIME");
        setDealDateProperties(dateProps.map((p) => ({ name: p.name, label: p.label })));
      })
      .catch(() => setDealDateProperties([]));
  }, []);

  useEffect(() => {
    if (!pipelineId) return;
    api
      .getForecastReport(pipelineId, undefined, dateProperty)
      .then(setForecast)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load forecast"));
    api
      .getForecastByCategoryReport(pipelineId)
      .then(setByCategory)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load forecast"));
    api
      .getMrrByMonthReport(pipelineId)
      .then(setMrr)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load forecast"));
    api
      .getForecastReconciliationReport(pipelineId)
      .then(setReconciliation)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load forecast"));
  }, [pipelineId, dateProperty]);

  useEffect(() => {
    if (!pipelineId || !teamId) {
      setByOwner(null);
      return;
    }
    api
      .getForecastByOwnerReport(pipelineId, teamId)
      .then(setByOwner)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load forecast roll-up"));
  }, [pipelineId, teamId]);

  if (pipelines.length === 0) return null;

  return (
    <>
      <h3>Deal forecast</h3>
      {pipelines.length > 1 && (
        <select value={pipelineId} onChange={(e) => setPipelineId(e.target.value)}>
          {pipelines.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      )}
      {error && <p className="error">{error}</p>}
      {dealDateProperties.length > 1 && (
        <label>
          Bucket by
          <select value={dateProperty} onChange={(e) => setDateProperty(e.target.value)}>
            {dealDateProperties.map((p) => (
              <option key={p.name} value={p.name}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {forecast && (
        <table>
          <thead>
            <tr>
              <th>Month ({dealDateProperties.find((p) => p.name === forecast.dateProperty)?.label ?? forecast.dateProperty})</th>
              <th>Deal count</th>
              <th>Total value</th>
              <th>Weighted (forecast)</th>
            </tr>
          </thead>
          <tbody>
            {forecast.months.map((m) => (
              <tr key={m.month}>
                <td>{m.month}</td>
                <td>{m.count}</td>
                <td>{formatMoney(m.totalValue, baseCurrency)}</td>
                <td>{formatMoney(m.weightedValue, baseCurrency)}</td>
              </tr>
            ))}
            {forecast.months.length === 0 && (
              <tr>
                <td colSpan={4}>No deals with a close date yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      )}

      {byCategory && (
        <>
          <h4>By forecast category</h4>
          <p className="nova-hint">
            A rep's own confidence that a deal closes (Pipeline / Best case / Most likely / Commit) - set on the deal
            record, independent of the stage-probability weighting above.
          </p>
          <BreakdownChart
            breakdown={byCategory.categories.map((c) => ({
              group: FORECAST_CATEGORY_LABELS[c.category] ?? c.category,
              value: c.totalValue,
            }))}
            chartType="BAR"
          />
          <table>
            <thead>
              <tr>
                <th>Category</th>
                <th>Deal count</th>
                <th>Total value</th>
              </tr>
            </thead>
            <tbody>
              {byCategory.categories.map((c) => (
                <tr key={c.category}>
                  <td>{FORECAST_CATEGORY_LABELS[c.category] ?? c.category}</td>
                  <td>{c.count}</td>
                  <td>{formatMoney(c.totalValue, baseCurrency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {reconciliation && (
        <>
          <h4>Forecast reconciliation</h4>
          <p className="nova-hint">
            Two different forecast numbers for the same pipeline, side by side instead of disconnected: the
            stage-probability model above vs. what reps have actually marked "Commit" or "Best case" themselves. A
            large gap between them is informative, not a bug - it tells you whether the model is more optimistic
            than your reps, or the other way around.
          </p>
          <table>
            <thead>
              <tr>
                <th>Stage-probability model</th>
                <th>Rep-committed (Commit + Best case)</th>
                <th>Delta</th>
                <th>Open deal count</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>{formatMoney(reconciliation.stageWeightedTotal, baseCurrency)}</td>
                <td>{formatMoney(reconciliation.repCommittedTotal, baseCurrency)}</td>
                <td>{formatMoney(reconciliation.delta, baseCurrency)}</td>
                <td>{reconciliation.dealCount}</td>
              </tr>
            </tbody>
          </table>
        </>
      )}

      {teams.length > 0 && (
        <>
          <h4>Forecast roll-up by rep</h4>
          <p className="nova-hint">
            Every rep on the selected team, including anyone with zero pipeline right now - shown explicitly
            instead of silently disappearing from the roll-up, so a manager can tell "nothing in pipeline" apart
            from "hasn't submitted yet".
          </p>
          {teams.length > 1 && (
            <select value={teamId} onChange={(e) => setTeamId(e.target.value)}>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
          {byOwner && (
            <table>
              <thead>
                <tr>
                  <th>Rep</th>
                  <th>Deal count</th>
                  <th>Total value</th>
                  <th>Weighted (forecast)</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {byOwner.owners.map((o) => (
                  <tr key={o.userId}>
                    <td>{o.userName}</td>
                    <td>{o.count}</td>
                    <td>{formatMoney(o.totalValue, baseCurrency)}</td>
                    <td>{formatMoney(o.weightedValue, baseCurrency)}</td>
                    <td>{o.hasPipeline ? "" : "No pipeline"}</td>
                  </tr>
                ))}
                {byOwner.owners.length === 0 && (
                  <tr>
                    <td colSpan={5}>This team has no members yet.</td>
                  </tr>
                )}
                <tr>
                  <td>
                    <strong>Team total</strong>
                  </td>
                  <td>
                    <strong>{byOwner.teamTotal.count}</strong>
                  </td>
                  <td>
                    <strong>{formatMoney(byOwner.teamTotal.totalValue, baseCurrency)}</strong>
                  </td>
                  <td>
                    <strong>{formatMoney(byOwner.teamTotal.weightedValue, baseCurrency)}</strong>
                  </td>
                  <td />
                </tr>
              </tbody>
            </table>
          )}
        </>
      )}

      {mrr && (
        <>
          <h4>MRR / ARR by month</h4>
          <p className="nova-hint">
            Recurring revenue from closed-won deals only - a deal counts from its close date until it's marked
            inactive (or forever, if it never is). Distinct from the one-off deal value above.
          </p>
          <BreakdownChart breakdown={mrr.months.map((m) => ({ group: m.month, value: m.mrr }))} chartType="LINE" />
          <table>
            <thead>
              <tr>
                <th>Month</th>
                <th>Active deals</th>
                <th>MRR</th>
                <th>ARR</th>
              </tr>
            </thead>
            <tbody>
              {mrr.months.map((m) => (
                <tr key={m.month}>
                  <td>{m.month}</td>
                  <td>{m.count}</td>
                  <td>{formatMoney(m.mrr, baseCurrency)}</td>
                  <td>{formatMoney(m.arr, baseCurrency)}</td>
                </tr>
              ))}
              {mrr.months.length === 0 && (
                <tr>
                  <td colSpan={4}>No closed-won deals with recurring revenue set yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}

function SavedReportCard({ report, onDeleted }: { report: SavedReportDto; onDeleted: () => void }) {
  const [result, setResult] = useState<PropertyBreakdownDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getSavedReportResult(report.id)
      .then(setResult)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load report"));
  }, [report.id]);

  async function remove() {
    try {
      await api.deleteSavedReport(report.id);
      onDeleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete report");
    }
  }

  return (
    <div className="object-type-card">
      <strong>
        {report.name} <span className="property-type">({report.objectType.label} by {report.propertyName})</span>
      </strong>
      <button type="button" onClick={remove}>
        Delete
      </button>
      {error && <p className="error">{error}</p>}
      {result && (
        <table>
          <thead>
            <tr>
              <th>{result.propertyName}</th>
              <th>Count</th>
            </tr>
          </thead>
          <tbody>
            {result.breakdown.map((row) => (
              <tr key={row.value}>
                <td>{row.value}</td>
                <td>{row.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function Reports() {
  const [overview, setOverview] = useState<ReportOverviewRowDto[]>([]);
  const [objectTypes, setObjectTypes] = useState<ObjectTypeDto[]>([]);
  const [selectedObjectType, setSelectedObjectType] = useState("");
  const [selectedProperty, setSelectedProperty] = useState("");
  const [breakdown, setBreakdown] = useState<PropertyBreakdownDto | null>(null);
  const [attribution, setAttribution] = useState<CampaignAttributionDto[] | null>(null);
  const [savedReports, setSavedReports] = useState<SavedReportDto[]>([]);
  const [reportName, setReportName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const baseCurrency = useBaseCurrency();

  function refreshSavedReports() {
    api.listSavedReports().then(setSavedReports).catch(() => setSavedReports([]));
  }

  useEffect(() => {
    api.getReportOverview().then(setOverview).catch((err) => setError(err instanceof Error ? err.message : "Failed to load overview"));
    api.getCampaignAttribution().then(setAttribution).catch(() => setAttribution(null));
    refreshSavedReports();
    api.listObjectTypes().then((types) => {
      setObjectTypes(types);
      if (types[0]) {
        setSelectedObjectType(types[0].name);
        if (types[0].properties[0]) setSelectedProperty(types[0].properties[0].name);
      }
    });
  }, []);

  async function saveReport(e: FormEvent) {
    e.preventDefault();
    try {
      await api.createSavedReport({ name: reportName, objectType: selectedObjectType, property: selectedProperty });
      setReportName("");
      setError(null);
      refreshSavedReports();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save report");
    }
  }

  useEffect(() => {
    if (!selectedObjectType || !selectedProperty) {
      setBreakdown(null);
      return;
    }
    api
      .getPropertyBreakdown(selectedObjectType, selectedProperty)
      .then(setBreakdown)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load breakdown"));
  }, [selectedObjectType, selectedProperty]);

  const currentProperties = objectTypes.find((t) => t.name === selectedObjectType)?.properties ?? [];

  return (
    <section>
      <h2>Reports</h2>
      {error && <p className="error">{error}</p>}

      <div className="report-stat-row">
        {overview.map((row) => (
          <div className="report-stat-tile" key={row.objectTypeName}>
            <div className="report-stat-value">{row.total}</div>
            <div className="report-stat-label">{row.label}</div>
            <div className="report-stat-sub">+{row.createdLast7Days} this week · +{row.createdLast30Days} this month</div>
          </div>
        ))}
      </div>

      <CommunicationsAnalyticsSection />

      <EmailHealthSection />

      {attribution && attribution.length > 0 && (
        <>
          <h3>Campaign attribution</h3>
          <table>
            <thead>
              <tr>
                <th>Campaign</th>
                <th>By association label</th>
                <th>Total deals</th>
                <th>Total value</th>
              </tr>
            </thead>
            <tbody>
              {attribution.map((a) => (
                <tr key={a.campaignId}>
                  <td>{a.campaignName}</td>
                  <td>
                    {a.byLabel.map((b) => `${b.label}: ${b.dealCount} (${formatMoney(b.totalValue, baseCurrency)})`).join(", ") ||
                      "(no associated deals)"}
                  </td>
                  <td>{a.totalDeals}</td>
                  <td>{formatMoney(a.totalValue, baseCurrency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <MultiTouchAttributionSection />
      <RepSplitAttributionSection />

      <ForecastSection />

      <h3>Build a report</h3>
      <form className="inline-form" onSubmit={saveReport}>
        <select
          value={selectedObjectType}
          onChange={(e) => {
            const name = e.target.value;
            setSelectedObjectType(name);
            const firstProp = objectTypes.find((t) => t.name === name)?.properties[0];
            setSelectedProperty(firstProp ? firstProp.name : "");
          }}
        >
          {objectTypes.map((t) => (
            <option key={t.name} value={t.name}>
              {t.label}
            </option>
          ))}
        </select>
        <select value={selectedProperty} onChange={(e) => setSelectedProperty(e.target.value)}>
          {currentProperties.map((p) => (
            <option key={p.name} value={p.name}>
              {p.label}
            </option>
          ))}
        </select>
        <input placeholder="Report name (to save)" value={reportName} onChange={(e) => setReportName(e.target.value)} />
        <button type="submit" disabled={!reportName}>
          Save as report
        </button>
      </form>

      {breakdown && (
        <table>
          <thead>
            <tr>
              <th>{breakdown.propertyName}</th>
              <th>Count</th>
            </tr>
          </thead>
          <tbody>
            {breakdown.breakdown.map((row) => (
              <tr key={row.value}>
                <td>{row.value}</td>
                <td>{row.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {savedReports.length > 0 && (
        <>
          <h3>Saved reports</h3>
          {savedReports.map((r) => (
            <SavedReportCard key={r.id} report={r} onDeleted={refreshSavedReports} />
          ))}
        </>
      )}
    </section>
  );
}
