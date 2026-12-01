import { useEffect, useState, type FormEvent } from "react";
import {
  api,
  type AttributionRowDto,
  type CampaignAttributionDto,
  type ForecastReportDto,
  type ObjectTypeDto,
  type PipelineDto,
  type PropertyBreakdownDto,
  type ReportOverviewRowDto,
  type SavedReportDto,
} from "./api.js";

const ATTRIBUTION_MODELS = ["first_touch", "last_touch", "linear"] as const;

function MultiTouchAttributionSection() {
  const [model, setModel] = useState<(typeof ATTRIBUTION_MODELS)[number]>("linear");
  const [rows, setRows] = useState<AttributionRowDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);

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
                <td>{r.totalValue.toFixed(2)}</td>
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

function ForecastSection() {
  const [pipelines, setPipelines] = useState<PipelineDto[]>([]);
  const [pipelineId, setPipelineId] = useState("");
  const [forecast, setForecast] = useState<ForecastReportDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .listPipelines("deal")
      .then((result) => {
        setPipelines(result);
        const def = result.find((p) => p.isDefault) ?? result[0];
        if (def) setPipelineId(def.id);
      })
      .catch(() => setPipelines([]));
  }, []);

  useEffect(() => {
    if (!pipelineId) return;
    api
      .getForecastReport(pipelineId)
      .then(setForecast)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load forecast"));
  }, [pipelineId]);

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
      {forecast && (
        <table>
          <thead>
            <tr>
              <th>Month</th>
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
                <td>{m.totalValue}</td>
                <td>{m.weightedValue.toFixed(2)}</td>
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
                    {a.byLabel.map((b) => `${b.label}: ${b.dealCount} ($${b.totalValue})`).join(", ") || "(no associated deals)"}
                  </td>
                  <td>{a.totalDeals}</td>
                  <td>${a.totalValue}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <MultiTouchAttributionSection />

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
