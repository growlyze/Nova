import { useEffect, useState } from "react";
import { api, type ChartType, type CustomReportBreakdownDto, type CustomReportDto, type ReportTemplateDto } from "./api.js";
import { useObjectTypes } from "./objectTypesContext.js";
import { BreakdownChart } from "./Charts.js";

const AGGREGATES = ["COUNT", "SUM", "AVG", "MIN", "MAX"] as const;
const CHART_TYPES: ChartType[] = ["BAR", "LINE", "PIE", "NUMBER"];

export function CustomReports() {
  const { objectTypes } = useObjectTypes();
  const [reports, setReports] = useState<CustomReportDto[]>([]);
  const [results, setResults] = useState<Record<string, CustomReportBreakdownDto>>({});
  const [templates, setTemplates] = useState<ReportTemplateDto[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [objectTypeName, setObjectTypeName] = useState("");
  const [groupByProperty, setGroupByProperty] = useState("");
  const [aggregate, setAggregate] = useState<(typeof AGGREGATES)[number]>("COUNT");
  const [valueProperty, setValueProperty] = useState("");
  const [chartType, setChartType] = useState<ChartType>("BAR");
  const [useJoin, setUseJoin] = useState(false);
  const [joinObjectTypeName, setJoinObjectTypeName] = useState("");
  const [joinAssociationLabel, setJoinAssociationLabel] = useState("");

  async function refresh() {
    try {
      const list = await api.listCustomReports();
      setReports(list);
      const entries = await Promise.all(list.map(async (r) => [r.id, await api.getCustomReportResult(r.id)] as const));
      setResults(Object.fromEntries(entries));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load custom reports");
    }
  }

  useEffect(() => {
    refresh();
    api.listReportTemplates().then(setTemplates).catch(() => {});
  }, []);

  async function useTemplate(key: string) {
    try {
      await api.createReportFromTemplate(key);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create report from template");
    }
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.createCustomReport({
        name,
        objectTypeName,
        groupByProperty,
        aggregate,
        valueProperty: aggregate === "COUNT" ? undefined : valueProperty,
        chartType,
        joinObjectTypeName: useJoin ? joinObjectTypeName : undefined,
        joinAssociationLabel: useJoin ? joinAssociationLabel : undefined,
      });
      setName("");
      setGroupByProperty("");
      setValueProperty("");
      setUseJoin(false);
      setJoinObjectTypeName("");
      setJoinAssociationLabel("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create report");
    }
  }

  async function remove(id: string) {
    await api.deleteCustomReport(id);
    await refresh();
  }

  return (
    <section>
      <h2>Custom reports</h2>
      <p className="nova-hint">
        Group one object type's records by a property and aggregate another, rendered as a chart - more flexible than a saved
        report's plain count.
      </p>
      {error && <p className="error">{error}</p>}

      {templates.length > 0 && (
        <div className="report-templates">
          <h3>Start from a template</h3>
          <div className="report-templates-grid">
            {templates.map((t) => (
              <div key={t.key} className="object-type-card report-template-card">
                <strong>{t.label}</strong>
                <p className="nova-hint">{t.description}</p>
                <button type="button" onClick={() => useTemplate(t.key)}>
                  Use this template
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <h3>Build your own</h3>
      <form onSubmit={create} className="inline-form" style={{ flexWrap: "wrap" }}>
        <input placeholder="Report name" value={name} onChange={(e) => setName(e.target.value)} required />
        <select value={objectTypeName} onChange={(e) => setObjectTypeName(e.target.value)} required>
          <option value="">Object type...</option>
          {objectTypes.map((t) => (
            <option key={t.id} value={t.name}>
              {t.label}
            </option>
          ))}
        </select>
        <input
          placeholder={useJoin ? "Group by property (on the associated object)" : "Group by property"}
          value={groupByProperty}
          onChange={(e) => setGroupByProperty(e.target.value)}
          required
        />
        <select value={aggregate} onChange={(e) => setAggregate(e.target.value as (typeof AGGREGATES)[number])}>
          {AGGREGATES.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
        {aggregate !== "COUNT" && (
          <input placeholder="Value property" value={valueProperty} onChange={(e) => setValueProperty(e.target.value)} required />
        )}
        <select value={chartType} onChange={(e) => setChartType(e.target.value as ChartType)}>
          {CHART_TYPES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <label>
          <input type="checkbox" checked={useJoin} onChange={(e) => setUseJoin(e.target.checked)} /> group by an associated
          object's property
        </label>
        {useJoin && (
          <>
            <select value={joinObjectTypeName} onChange={(e) => setJoinObjectTypeName(e.target.value)} required>
              <option value="">Associated object type...</option>
              {objectTypes.map((t) => (
                <option key={t.id} value={t.name}>
                  {t.label}
                </option>
              ))}
            </select>
            <input
              placeholder="Association label (e.g. primary_company)"
              value={joinAssociationLabel}
              onChange={(e) => setJoinAssociationLabel(e.target.value)}
              required
            />
          </>
        )}

        <button type="submit">Create report</button>
      </form>

      <div className="dashboard-tiles">
        {reports.map((r) => (
          <div key={r.id} className="object-type-card dashboard-tile">
            <strong>{r.name}</strong>
            <p className="nova-hint">
              {r.objectType.label} {r.aggregate.toLowerCase()}
              {r.valueProperty ? ` of ${r.valueProperty}` : ""}, grouped by {r.groupByProperty}
              {r.joinObjectType ? ` on the associated ${r.joinObjectType.label} (via "${r.joinAssociationLabel}")` : ""}
            </p>
            {results[r.id] && <BreakdownChart chartType={r.chartType} breakdown={results[r.id].breakdown} />}
            <button type="button" onClick={() => remove(r.id)}>
              Delete
            </button>
          </div>
        ))}
        {reports.length === 0 && <p>No custom reports yet.</p>}
      </div>
    </section>
  );
}
