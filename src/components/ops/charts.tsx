"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

const PALETTE = ["#18181b", "#52525b", "#0f766e", "#a1a1aa", "#d97706", "#dc2626"];

const TOOLTIP_STYLE = {
  backgroundColor: "#ffffff",
  border: "1px solid #e4e4e7",
  borderRadius: "6px",
  fontSize: "12px",
  boxShadow: "0 1px 3px rgba(0,0,0,0.06)",
};

export function OpsBarChart({
  title,
  data,
  labelKey,
  valueKey,
}: {
  title: string;
  data: Array<Record<string, string | number>>;
  labelKey: string;
  valueKey: string;
}) {
  return (
    <div className="rounded-lg border border-zinc-200 bg-white p-5">
      <h3 className="mb-4 text-xs font-semibold uppercase tracking-wide text-zinc-500">
        {title}
      </h3>
      {data.length === 0 ? (
        <p className="py-12 text-center text-sm text-zinc-400">
          No data recorded yet.
        </p>
      ) : (
        <div className="h-60 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data}
              margin={{ top: 4, right: 8, left: -16, bottom: 28 }}
            >
              <CartesianGrid strokeDasharray="2 4" stroke="#f4f4f5" vertical={false} />
              <XAxis
                dataKey={labelKey}
                tick={{ fontSize: 10, fill: "#71717a" }}
                axisLine={{ stroke: "#e4e4e7" }}
                tickLine={false}
                interval={0}
                angle={-16}
                textAnchor="end"
              />
              <YAxis
                tick={{ fontSize: 11, fill: "#71717a" }}
                axisLine={false}
                tickLine={false}
                allowDecimals={false}
              />
              <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: "#f4f4f5" }} />
              <Bar dataKey={valueKey} fill="#18181b" radius={[3, 3, 0, 0]} maxBarSize={42} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}

export function OpsPieChart({
  title,
  data,
  nameKey,
  valueKey,
}: {
  title: string;
  data: Array<Record<string, string | number>>;
  nameKey: string;
  valueKey: string;
}) {
  return (
    <div className="rounded-lg border border-zinc-200 bg-white p-5">
      <h3 className="mb-4 text-xs font-semibold uppercase tracking-wide text-zinc-500">
        {title}
      </h3>
      {data.length === 0 ? (
        <p className="py-12 text-center text-sm text-zinc-400">
          No data recorded yet.
        </p>
      ) : (
        <div className="flex h-60 flex-col items-center gap-4 sm:flex-row">
          <div className="h-52 w-full sm:w-52 shrink-0">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={data}
                  dataKey={valueKey}
                  nameKey={nameKey}
                  cx="50%"
                  cy="50%"
                  innerRadius={48}
                  outerRadius={76}
                  paddingAngle={2}
                >
                  {data.map((_, index) => (
                    <Cell
                      key={`cell-${index}`}
                      fill={PALETTE[index % PALETTE.length]}
                      stroke="none"
                    />
                  ))}
                </Pie>
                <Tooltip contentStyle={TOOLTIP_STYLE} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="flex flex-1 flex-wrap gap-x-5 gap-y-2 text-xs sm:flex-col">
            {data.map((row, index) => (
              <div key={String(row[nameKey])} className="flex items-center justify-between gap-3">
                <span className="flex items-center gap-2 text-zinc-600">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: PALETTE[index % PALETTE.length] }}
                  />
                  <span className="uppercase">{String(row[nameKey])}</span>
                </span>
                <span className="font-mono font-medium text-zinc-900 tabular-nums">
                  {String(row[valueKey])}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
