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

const PALETTE = [
  "#2563eb",
  "#0ea5e9",
  "#10b981",
  "#f59e0b",
  "#6366f1",
  "#ef4444",
];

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
    <div className="rounded-xl border bg-card p-5 shadow-sm">
      <h3 className="mb-4 text-sm font-semibold text-foreground">{title}</h3>
      {data.length === 0 ? (
        <p className="py-12 text-center text-sm text-muted-foreground">
          No data recorded yet.
        </p>
      ) : (
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 8, right: 8, left: -12, bottom: 24 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis
                dataKey={labelKey}
                tick={{ fontSize: 11, fill: "#475569" }}
                interval={0}
                angle={-18}
                textAnchor="end"
              />
              <YAxis tick={{ fontSize: 11, fill: "#475569" }} allowDecimals={false} />
              <Tooltip />
              <Bar dataKey={valueKey} fill="#2563eb" radius={[4, 4, 0, 0]} />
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
    <div className="rounded-xl border bg-card p-5 shadow-sm">
      <h3 className="mb-4 text-sm font-semibold text-foreground">{title}</h3>
      {data.length === 0 ? (
        <p className="py-12 text-center text-sm text-muted-foreground">
          No data recorded yet.
        </p>
      ) : (
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={data}
                dataKey={valueKey}
                nameKey={nameKey}
                cx="50%"
                cy="50%"
                outerRadius={82}
                label
              >
                {data.map((_, index) => (
                  <Cell
                    key={`cell-${index}`}
                    fill={PALETTE[index % PALETTE.length]}
                  />
                ))}
              </Pie>
              <Tooltip />
            </PieChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
