"use client";

import { useEffect, useState } from "react";
import { AlertCircle, KeyRound, LogOut, RefreshCw } from "lucide-react";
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

function PrimaryKpiCard({
  label,
  value,
  hint,
  progressPct,
}: {
  label: string;
  value: string | number;
  hint?: string;
  progressPct?: number;
}) {
  return (
    <div className="rounded-lg border border-zinc-200 bg-white p-5">
      <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
        {label}
      </p>
      <p className="mt-2.5 text-3xl font-semibold tracking-tight text-zinc-950 tabular-nums">
        {value}
      </p>
      {typeof progressPct === "number" && (
        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-zinc-100">
          <div
            className="h-full rounded-full bg-emerald-600 transition-all duration-300"
            style={{ width: `${Math.min(100, Math.max(0, progressPct))}%` }}
          />
        </div>
      )}
      {hint && (
        <p className="mt-2 text-[11px] leading-snug text-zinc-500">{hint}</p>
      )}
    </div>
  );
}

function SecondaryMetricCell({
  label,
  value,
  hint,
}: {
  label: string;
  value: string | number;
  hint?: string;
}) {
  return (
    <div className="px-5 py-4">
      <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
        {label}
      </p>
      <p className="mt-1.5 font-mono text-xl font-semibold tracking-tight text-zinc-950 tabular-nums">
        {value}
      </p>
      {hint && <p className="mt-1 text-[11px] text-zinc-500">{hint}</p>}
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="h-28 animate-pulse rounded-lg border border-zinc-200 bg-white p-5"
          >
            <div className="h-3 w-24 rounded bg-zinc-100" />
            <div className="mt-3 h-8 w-20 rounded bg-zinc-100" />
          </div>
        ))}
      </div>
      <div className="h-24 animate-pulse rounded-lg border border-zinc-200 bg-white" />
      <div className="grid gap-3 lg:grid-cols-2">
        <div className="h-72 animate-pulse rounded-lg border border-zinc-200 bg-white" />
        <div className="h-72 animate-pulse rounded-lg border border-zinc-200 bg-white" />
      </div>
    </div>
  );
}

export default function OpsOverviewPage() {
  const [opsKey, setOpsKey] = useState("");
  const [metrics, setMetrics] = useState<OverviewMetrics | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const loadMetrics = async (options?: { silent401?: boolean }) => {
    setLoading(true);
    if (!options?.silent401) {
      setError(null);
    }
    try {
      const res = await fetch("/api/ops/overview", {
        credentials: "same-origin",
      });
      if (res.status === 401 && options?.silent401) {
        setMetrics(null);
        return;
      }
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      setMetrics((await res.json()) as OverviewMetrics);
      setLastUpdated(new Date());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load overview");
      setMetrics(null);
    } finally {
      setLoading(false);
    }
  };

  const signInAndLoad = async (key: string) => {
    const trimmed = key.trim();
    if (!trimmed) return;
    setLoading(true);
    setError(null);
    try {
      const sessionRes = await fetch("/api/ops/session", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: trimmed }),
      });
      if (!sessionRes.ok) {
        const body = (await sessionRes.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(body.error ?? `HTTP ${sessionRes.status}`);
      }
      setOpsKey("");
      await loadMetrics();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
      setMetrics(null);
      setLoading(false);
    }
  };

  const signOut = async () => {
    try {
      await fetch("/api/ops/session", {
        method: "DELETE",
        credentials: "same-origin",
      });
    } catch {
      // Clear local UI state even if the network call fails.
    }
    setOpsKey("");
    setMetrics(null);
    setError(null);
    setLastUpdated(null);
  };

  useEffect(() => {
    void loadMetrics({ silent401: true });
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-zinc-200 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-950">
            Operations Overview
          </h1>
          <p className="mt-1 text-[13px] text-zinc-500">
            Scheduled and updated TMS actions are tracked separately from physical delivery completion.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void signInAndLoad(opsKey);
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <input
            type="password"
            placeholder="Ops API key"
            value={opsKey}
            onChange={(e) => setOpsKey(e.target.value)}
            className="h-9 w-44 rounded-md border border-zinc-300 bg-white px-3 text-[13px] text-zinc-950 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none focus:ring-1 focus:ring-zinc-900"
          />
          <button
            type="submit"
            disabled={loading}
            className="h-9 rounded-md bg-zinc-950 px-3.5 text-[13px] font-medium text-white transition-colors hover:bg-zinc-800 disabled:opacity-50"
          >
            {loading ? "Loading..." : "Load"}
          </button>
          {metrics && (
            <>
              <button
                type="button"
                onClick={() => void loadMetrics()}
                disabled={loading}
                aria-label="Refresh metrics"
                className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-zinc-300 bg-white text-zinc-600 transition-colors hover:bg-zinc-50 hover:text-zinc-950 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
                />
              </button>
              <button
                type="button"
                onClick={() => void signOut()}
                aria-label="Sign out of Ops Desk"
                className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-zinc-300 bg-white text-zinc-600 transition-colors hover:bg-zinc-50 hover:text-red-700"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </form>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <span>{error}</span>
        </div>
      )}

      {loading && !metrics && <OverviewSkeleton />}

      {!metrics && !error && !loading && (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-zinc-300 bg-white px-6 py-20 text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-md border border-zinc-200 bg-zinc-50 text-zinc-500">
            <KeyRound className="h-4 w-4" />
          </div>
          <p className="mt-4 text-sm font-medium text-zinc-950">
            Authenticate to view live operations data
          </p>
          <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-zinc-500">
            Enter your server-configured{" "}
            <code className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-[11px] text-zinc-800">
              OPS_API_KEY
            </code>{" "}
            above to load PostgreSQL metrics. No TMS credentials are ever
            requested in the browser.
          </p>
        </div>
      )}

      {metrics && (
        <>
          {/* Primary KPIs */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <PrimaryKpiCard label="Total NDRs" value={metrics.totalNdrs} />
            <PrimaryKpiCard
              label="Contacted Shipments"
              value={metrics.contactedShipments}
            />
            <PrimaryKpiCard
              label="Rescue Actions Synced"
              value={metrics.rescueActionsCompleted}
              hint="Reattempt, address, or prepaid verified"
            />
            <PrimaryKpiCard
              label="Rescue Action Rate"
              value={`${metrics.rescueActionRatePct}%`}
              progressPct={metrics.rescueActionRatePct}
              hint={metrics.definitions.rescueActionRatePct}
            />
          </div>

          {/* Secondary hairline metric strip */}
          <div className="grid grid-cols-2 divide-y divide-zinc-200 overflow-hidden rounded-lg border border-zinc-200 bg-white sm:grid-cols-4 sm:divide-x sm:divide-y-0">
            <SecondaryMetricCell
              label="RTO Confirmed"
              value={metrics.rtoConfirmed}
            />
            <SecondaryMetricCell
              label="Pending Human Reviews"
              value={metrics.pendingHumanReviews}
            />
            <SecondaryMetricCell
              label="Median Time to Resolve"
              value={
                metrics.medianTimeToResolveMin === null
                  ? "—"
                  : `${metrics.medianTimeToResolveMin} min`
              }
              hint="Target: under 120 min"
            />
            <SecondaryMetricCell
              label="Cost per Rescue"
              value={
                metrics.estimatedCostPerRescueInr === null
                  ? "—"
                  : `₹${metrics.estimatedCostPerRescueInr}`
              }
              hint={`Target: ≤ ₹${metrics.targetCostPerRescueInr}`}
            />
          </div>

          {/* Charts */}
          <div className="grid gap-3 lg:grid-cols-2">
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

          {/* Honest definitions footer */}
          <div className="flex flex-col justify-between gap-2 rounded-lg border border-zinc-200 bg-zinc-50/70 px-4 py-3 text-[11px] text-zinc-500 sm:flex-row sm:items-center">
            <p>{metrics.definitions.rescueActionsCompleted}</p>
            <div className="flex shrink-0 flex-wrap items-center gap-3 font-mono tabular-nums">
              <span className="text-zinc-700">
                Total measured cost: ₹{metrics.totalMeasuredCostInr.toFixed(2)}
              </span>
              {lastUpdated && (
                <span className="text-zinc-400">
                  Updated {lastUpdated.toLocaleTimeString()}
                </span>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
