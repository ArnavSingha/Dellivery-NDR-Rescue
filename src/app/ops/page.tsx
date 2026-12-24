"use client";

import { useEffect, useState } from "react";
import { OpsBarChart, OpsPieChart } from "@/components/ops/charts";

interface OverviewMetrics {
  totalNdrs: number;
  contactedShipments: number;
  rescueActionsCompleted: number;
  rtoConfirmed: number;
  optedOutCount: number;
  pendingHumanReviews: number;
  rescueActionRatePct: number;
  medianTimeToResolveMin: number | null;
  totalMeasuredCostInr: number;
  estimatedCostPerRescueInr: number | null;
  targetCostPerRescueInr: number;
  byReason: Array<{ reasonCode: string; count: number }>;
  byLanguage: Array<{ language: string; count: number }>;
  byOutcome: Array<{ outcomeType: string; count: number }>;
  definitions: {
    rescueActionRatePct: string;
    rescueActionsCompleted: string;
    estimatedCostPerRescueInr: string;
  };
}

function KpiCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: string | number;
  hint?: string;
}) {
  return (
    <div className="rounded-xl border bg-white p-4 shadow-sm">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
        {label}
      </p>
      <p className="mt-2 text-2xl font-semibold text-slate-900">{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

export default function OpsOverviewPage() {
  const [opsKey, setOpsKey] = useState("");
  const [metrics, setMetrics] = useState<OverviewMetrics | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadMetrics = async (key: string) => {
    if (!key.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/ops/overview", {
        headers: { "x-ops-api-key": key.trim() },
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      setMetrics((await res.json()) as OverviewMetrics);
      sessionStorage.setItem("ops_api_key", key.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load overview");
      setMetrics(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const saved = sessionStorage.getItem("ops_api_key");
    if (saved) {
      setOpsKey(saved);
      void loadMetrics(saved);
    }
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Operations Overview
          </h1>
          <p className="text-sm text-slate-500">
            Scheduled/updated rescue actions are tracked separately from physical delivery completion.
          </p>
        </div>
        <div className="flex gap-2">
          <input
            type="password"
            placeholder="Ops API key"
            value={opsKey}
            onChange={(e) => setOpsKey(e.target.value)}
            className="h-9 w-48 rounded-md border border-slate-300 bg-white px-3 text-sm"
          />
          <button
            onClick={() => void loadMetrics(opsKey)}
            disabled={loading}
            className="h-9 rounded-md bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {loading ? "Loading..." : "Load"}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {!metrics && !error && (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
          Enter your Ops API key (`OPS_API_KEY`) to view live metrics from PostgreSQL. No TMS credentials are ever requested in the browser.
        </div>
      )}

      {metrics && (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <KpiCard label="Total NDRs" value={metrics.totalNdrs} />
            <KpiCard
              label="Contacted Shipments"
              value={metrics.contactedShipments}
            />
            <KpiCard
              label="Rescue Actions Synced"
              value={metrics.rescueActionsCompleted}
              hint="Reattempt/address/prepaid (not physical delivery)"
            />
            <KpiCard
              label="Rescue Action Rate"
              value={`${metrics.rescueActionRatePct}%`}
              hint={metrics.definitions.rescueActionRatePct}
            />
            <KpiCard label="RTO Confirmed" value={metrics.rtoConfirmed} />
            <KpiCard
              label="Pending Human Reviews"
              value={metrics.pendingHumanReviews}
            />
            <KpiCard
              label="Median Time to Resolve"
              value={
                metrics.medianTimeToResolveMin === null
                  ? "—"
                  : `${metrics.medianTimeToResolveMin} min`
              }
              hint="Target: < 120 min"
            />
            <KpiCard
              label="Cost per Rescue"
              value={
                metrics.estimatedCostPerRescueInr === null
                  ? "—"
                  : `₹${metrics.estimatedCostPerRescueInr}`
              }
              hint={`Target: ≤ ₹${metrics.targetCostPerRescueInr}`}
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <OpsBarChart
              title="NDR Volume by Reason Code"
              data={metrics.byReason}
              labelKey="reasonCode"
              valueKey="count"
            />
            <OpsPieChart
              title="Detected Language Mix"
              data={metrics.byLanguage}
              nameKey="language"
              valueKey="count"
            />
          </div>

          <OpsBarChart
            title="Outcomes Breakdown"
            data={metrics.byOutcome}
            labelKey="outcomeType"
            valueKey="count"
          />
        </>
      )}
    </div>
  );
}
