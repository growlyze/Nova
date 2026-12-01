import type { ChartType } from "./api.js";

// Validated default categorical palette (fixed order - see the dataviz
// skill's references/palette.md). Used for PIE, where each slice IS the
// identity and there's no labeled axis to carry it instead. BAR/LINE use
// one hue (slot 1) since they have only one measure - the category axis
// already carries identity, so a second hue per bar would encode nothing.
const CATEGORICAL = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
const SERIES_1 = CATEGORICAL[0];
const TEXT_PRIMARY = "#191919";
const TEXT_SECONDARY = "#666666";
const GRIDLINE = "#e7e7e7";
const BASELINE = "#c2c2c2";

interface Point {
  group: string;
  value: number;
}

function formatValue(n: number): string {
  if (Number.isInteger(n)) return n.toLocaleString();
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function BarChart({ data }: { data: Point[] }) {
  const width = 480;
  const barHeight = 28;
  const gap = 10;
  const labelWidth = 120;
  const maxValue = Math.max(...data.map((d) => d.value), 1);
  const plotWidth = width - labelWidth - 50;
  const height = data.length * (barHeight + gap) + gap;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} width="100%" style={{ maxWidth: width, fontFamily: "system-ui, sans-serif" }}>
      <line x1={labelWidth} y1={0} x2={labelWidth} y2={height} stroke={BASELINE} strokeWidth={1} />
      {data.map((d, i) => {
        const y = gap + i * (barHeight + gap);
        const w = (d.value / maxValue) * plotWidth;
        return (
          <g key={d.group}>
            <text x={labelWidth - 8} y={y + barHeight / 2} textAnchor="end" dominantBaseline="middle" fontSize={12} fill={TEXT_SECONDARY}>
              {d.group}
            </text>
            <rect x={labelWidth} y={y} width={Math.max(w, 2)} height={barHeight} rx={4} fill={SERIES_1} />
            <text x={labelWidth + w + 6} y={y + barHeight / 2} dominantBaseline="middle" fontSize={12} fill={TEXT_PRIMARY}>
              {formatValue(d.value)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function LineChart({ data }: { data: Point[] }) {
  const width = 480;
  const height = 220;
  const padding = 32;
  const maxValue = Math.max(...data.map((d) => d.value), 1);
  const plotWidth = width - padding * 2;
  const plotHeight = height - padding * 2;
  const stepX = data.length > 1 ? plotWidth / (data.length - 1) : 0;

  const points = data.map((d, i) => ({
    x: padding + i * stepX,
    y: padding + plotHeight - (d.value / maxValue) * plotHeight,
    ...d,
  }));
  const path = points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x},${p.y}`).join(" ");

  return (
    <svg viewBox={`0 0 ${width} ${height}`} width="100%" style={{ maxWidth: width, fontFamily: "system-ui, sans-serif" }}>
      <line x1={padding} y1={height - padding} x2={width - padding} y2={height - padding} stroke={BASELINE} strokeWidth={1} />
      <line x1={padding} y1={padding} x2={padding} y2={height - padding} stroke={GRIDLINE} strokeWidth={1} />
      <path d={path} fill="none" stroke={SERIES_1} strokeWidth={2} />
      {points.map((p) => (
        <g key={p.group}>
          <circle cx={p.x} cy={p.y} r={4} fill={SERIES_1} />
          <text x={p.x} y={height - padding + 16} textAnchor="middle" fontSize={11} fill={TEXT_SECONDARY}>
            {p.group}
          </text>
        </g>
      ))}
    </svg>
  );
}

function PieChart({ data }: { data: Point[] }) {
  const total = data.reduce((sum, d) => sum + d.value, 0) || 1;
  const size = 220;
  const r = 90;
  const cx = size / 2;
  const cy = size / 2;
  let angle = -Math.PI / 2;

  const slices = data.map((d, i) => {
    const fraction = d.value / total;
    const start = angle;
    const end = angle + fraction * Math.PI * 2;
    angle = end;
    const x1 = cx + r * Math.cos(start);
    const y1 = cy + r * Math.sin(start);
    const x2 = cx + r * Math.cos(end);
    const y2 = cy + r * Math.sin(end);
    const largeArc = end - start > Math.PI ? 1 : 0;
    return {
      path: `M${cx},${cy} L${x1},${y1} A${r},${r} 0 ${largeArc} 1 ${x2},${y2} Z`,
      color: CATEGORICAL[i % CATEGORICAL.length],
      ...d,
      fraction,
    };
  });

  return (
    <div style={{ display: "flex", gap: "1.5rem", alignItems: "center", flexWrap: "wrap" }}>
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} style={{ fontFamily: "system-ui, sans-serif" }}>
        {slices.map((s) => (
          <path key={s.group} d={s.path} fill={s.color} stroke="#fff" strokeWidth={2} />
        ))}
      </svg>
      <ul style={{ listStyle: "none", padding: 0, margin: 0, fontSize: "0.85rem" }}>
        {slices.map((s) => (
          <li key={s.group} style={{ display: "flex", alignItems: "center", gap: "0.4rem", marginBottom: "0.25rem" }}>
            <span style={{ width: 10, height: 10, borderRadius: 2, background: s.color, display: "inline-block", flexShrink: 0 }} />
            <span style={{ color: TEXT_PRIMARY }}>{s.group}</span>
            <span style={{ color: TEXT_SECONDARY }}>
              {formatValue(s.value)} ({(s.fraction * 100).toFixed(0)}%)
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function NumberStat({ data }: { data: Point[] }) {
  const total = data.reduce((sum, d) => sum + d.value, 0);
  return (
    <div>
      <div style={{ fontSize: "2.5rem", fontWeight: 600, color: TEXT_PRIMARY, fontVariantNumeric: "proportional-nums" }}>
        {formatValue(total)}
      </div>
      <table style={{ marginTop: "0.5rem", fontSize: "0.85rem" }}>
        <tbody>
          {data.map((d) => (
            <tr key={d.group}>
              <td style={{ color: TEXT_SECONDARY, paddingRight: "0.75rem" }}>{d.group}</td>
              <td style={{ color: TEXT_PRIMARY }}>{formatValue(d.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Renders a {group,value}[] breakdown as the requested chart type - plain
 * inline SVG, no charting library dependency. A table view is always
 * available too (every chart type's data is just the breakdown array),
 * satisfying the dataviz skill's "table view must exist" accessibility
 * requirement without a separate code path. */
export function BreakdownChart({ breakdown, chartType }: { breakdown: Point[]; chartType: ChartType }) {
  if (breakdown.length === 0) return <p className="nova-hint">No data yet.</p>;
  switch (chartType) {
    case "BAR":
      return <BarChart data={breakdown} />;
    case "LINE":
      return <LineChart data={breakdown} />;
    case "PIE":
      return <PieChart data={breakdown} />;
    case "NUMBER":
      return <NumberStat data={breakdown} />;
  }
}
