import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { DayByProjectPoint, DayPoint, PeriodPoint, ProjectSlice } from "../api";
import { formatDuration, formatHours, parseApiDate } from "../lib/format";

const AXIS = {
  stroke: "#6e6960",
  fontSize: 10,
  fontFamily: "'Azeret Mono Variable', monospace",
};

/** Empty days render as a dim stub of the accent so gaps read as gaps. */
function dim(hex: string): string {
  return `${hex}33`;
}

interface TooltipProps {
  active?: boolean;
  payload?: { value: number }[];
  label?: string;
}

function ChartTip({ active, payload, label }: TooltipProps) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tip">
      <div className="chart-tip-label">{label}</div>
      <div className="chart-tip-value">{formatHours(payload[0].value, 2)} h</div>
    </div>
  );
}

const CURSOR = { fill: "rgba(201, 162, 39, 0.07)" };

function Frame({ children }: { children: React.ReactElement }) {
  return (
    <ResponsiveContainer width="100%" height={190}>
      {children}
    </ResponsiveContainer>
  );
}

export function DailyChart({ data, color = "#c9a227" }: { data: DayPoint[]; color?: string }) {
  const shaped = data.map((d) => ({
    label: new Date(`${d.date}T00:00:00`).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    }),
    hours: d.hours,
  }));

  return (
    <Frame>
      <BarChart data={shaped} margin={{ top: 4, right: 2, bottom: 0, left: 0 }}>
        <CartesianGrid strokeDasharray="2 4" stroke="#232329" vertical={false} />
        <XAxis
          dataKey="label"
          {...AXIS}
          tickLine={false}
          axisLine={{ stroke: "#232329" }}
          interval="preserveStartEnd"
          minTickGap={30}
        />
        <YAxis
          {...AXIS}
          tickLine={false}
          axisLine={false}
          width={48}
          domain={[0, (dataMax: number) => Math.max(Math.ceil(dataMax), 1)]}
        />
        <Tooltip content={<ChartTip />} cursor={CURSOR} />
        <Bar dataKey="hours" radius={[1, 1, 0, 0]}>
          {shaped.map((d, i) => (
            <Cell key={i} fill={d.hours > 0 ? color : dim(color)} />
          ))}
        </Bar>
      </BarChart>
    </Frame>
  );
}

interface StackTooltipProps {
  active?: boolean;
  payload?: { dataKey?: string | number; value: number; color?: string; name?: string }[];
  label?: string;
}

/** Lists every project that contributed to the hovered day, plus the day's total. */
function StackTip({ active, payload, label }: StackTooltipProps) {
  if (!active || !payload?.length) return null;
  const contributing = payload.filter((p) => p.value > 0);
  if (!contributing.length) return null;

  const total = contributing.reduce((sum, p) => sum + p.value, 0);
  return (
    <div className="chart-tip">
      <div className="chart-tip-label">{label}</div>
      {contributing.map((p) => (
        <div key={String(p.dataKey)} className="chart-tip-row">
          <span className="chart-tip-swatch" style={{ background: p.color }} />
          <span className="chart-tip-name">{p.name}</span>
          <span className="chart-tip-num">{formatDuration(p.value * 60)}</span>
        </div>
      ))}
      {contributing.length > 1 && (
        <div className="chart-tip-total">
          <span>Total</span>
          <span>{formatDuration(total * 60)}</span>
        </div>
      )}
    </div>
  );
}

/**
 * Minutes added per day, split by project.
 *
 * Stacked rather than grouped: the column height is the day's total practice,
 * which is the number you actually want to see trending, and the segments show
 * where it went. Days with nothing are still plotted so gaps read as gaps.
 */
export function DailyByProjectChart({
  data,
  projects,
}: {
  data: DayByProjectPoint[];
  projects: ProjectSlice[];
}) {
  const shaped = data.map((d) => {
    const row: Record<string, string | number> = {
      label: parseApiDate(d.date).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
      }),
      total: d.total_minutes,
    };
    for (const p of projects) row[p.project_id] = d.minutes[p.project_id] ?? 0;
    return row;
  });

  const anyTime = data.some((d) => d.total_minutes > 0);
  if (!projects.length || !anyTime) {
    return (
      <div className="chart-empty">
        <span className="label">No time logged in this window yet</span>
      </div>
    );
  }

  return (
    <>
      <Frame>
        <BarChart data={shaped} margin={{ top: 4, right: 2, bottom: 0, left: 0 }}>
          <CartesianGrid strokeDasharray="2 4" stroke="#232329" vertical={false} />
          <XAxis
            dataKey="label"
            {...AXIS}
            tickLine={false}
            axisLine={{ stroke: "#232329" }}
            interval="preserveStartEnd"
            minTickGap={30}
          />
          <YAxis
            {...AXIS}
            tickLine={false}
            axisLine={false}
            width={48}
            domain={[0, (dataMax: number) => Math.max(Math.ceil(dataMax / 30) * 30, 30)]}
          />
          <Tooltip content={<StackTip />} cursor={CURSOR} />
          {projects.map((p, i) => (
            <Bar
              key={p.project_id}
              dataKey={p.project_id}
              name={p.name}
              stackId="day"
              fill={p.color}
              // Only the top-most segment gets the rounded cap. Recharts draws
              // series in order, so that's the last one.
              radius={i === projects.length - 1 ? [1, 1, 0, 0] : undefined}
            />
          ))}
        </BarChart>
      </Frame>

      <div className="chart-legend">
        {projects.map((p) => (
          <span key={p.project_id} className="chart-legend-item">
            <span className="chart-tip-swatch" style={{ background: p.color }} />
            {p.name}
          </span>
        ))}
      </div>
    </>
  );
}

export function PeriodChart({
  data,
  color = "#c9a227",
  formatLabel,
}: {
  data: PeriodPoint[];
  color?: string;
  formatLabel: (period: string) => string;
}) {
  const shaped = data.map((d) => ({ label: formatLabel(d.period), hours: d.hours }));

  return (
    <Frame>
      <BarChart data={shaped} margin={{ top: 4, right: 2, bottom: 0, left: 0 }}>
        <CartesianGrid strokeDasharray="2 4" stroke="#232329" vertical={false} />
        <XAxis
          dataKey="label"
          {...AXIS}
          tickLine={false}
          axisLine={{ stroke: "#232329" }}
          interval="preserveStartEnd"
          minTickGap={26}
        />
        <YAxis
          {...AXIS}
          tickLine={false}
          axisLine={false}
          width={48}
          domain={[0, (dataMax: number) => Math.max(Math.ceil(dataMax), 1)]}
        />
        <Tooltip content={<ChartTip />} cursor={CURSOR} />
        <Bar dataKey="hours" radius={[1, 1, 0, 0]}>
          {shaped.map((d, i) => (
            <Cell key={i} fill={d.hours > 0 ? color : dim(color)} />
          ))}
        </Bar>
      </BarChart>
    </Frame>
  );
}
