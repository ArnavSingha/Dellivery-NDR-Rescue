"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AlertCircle, RotateCcw, Search } from "lucide-react";
import { StatusBadge } from "@/components/ops/status-badge";

interface InboxItem {
  id: string;
  humanTakeoverActive: boolean;
  totalCostInr: number;
  state: { status: string; detectedLanguage: string } | null;
  outcome: { outcomeType: string; tmsSynced: boolean } | null;
  ndrEvent: {
    externalNdrId: string;
    reasonCode: string;
    shipment: {
      awb: string;
      codAmount: number;
      addressCity: string;
      addressPincode: string;
      brand: { name: string; slug: string };
    };
  };
}

const STATE_TABS = [
  { value: "", label: "All" },
  { value: "WAITING_FOR_CUSTOMER", label: "Waiting" },
  { value: "AWAITING_CONFIRMATION", label: "Confirming" },
  { value: "RESOLVED", label: "Resolved" },
  { value: "RTO_CONFIRMED", label: "RTO" },
  { value: "OPTED_OUT", label: "Opted Out" },
  { value: "HUMAN_HANDOFF", label: "Handoff" },
];

const PER_PAGE = 25;

export default function OpsInboxPage() {
  const [awb, setAwb] = useState("");
  const [brand, setBrand] = useState("");
  const [reason, setReason] = useState("");
  const [language, setLanguage] = useState("");
  const [stateFilter, setStateFilter] = useState("");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<InboxItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchInbox = async (overrides?: {
    awb?: string;
    brand?: string;
    reason?: string;
    language?: string;
    state?: string;
    page?: number;
  }) => {
    setLoading(true);
    setError(null);
    try {
      const nextAwb = overrides?.awb ?? awb;
      const nextBrand = overrides?.brand ?? brand;
      const nextReason = overrides?.reason ?? reason;
      const nextLang = overrides?.language ?? language;
      const nextState = overrides?.state ?? stateFilter;
      const nextPage = overrides?.page ?? page;

      const qs = new URLSearchParams();
      if (nextAwb.trim()) qs.set("awb", nextAwb.trim());
      if (nextBrand.trim()) qs.set("brand", nextBrand.trim());
      if (nextReason) qs.set("reason", nextReason);
      if (nextLang) qs.set("language", nextLang);
      if (nextState) qs.set("state", nextState);
      qs.set("page", String(nextPage));
      qs.set("per_page", String(PER_PAGE));

      const res = await fetch(`/api/ops/inbox?${qs.toString()}`, {
        credentials: "same-origin",
      });
      if (res.status === 401) {
        throw new Error(
          "Sign in with your Ops API key on the Overview page first.",
        );
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        page?: number;
        per_page?: number;
        total: number;
        items: InboxItem[];
      };
      setItems(data.items);
      setTotal(data.total);
      setPage(data.page ?? nextPage);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load inbox");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchInbox({ page: 1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hasFilters = Boolean(awb || brand || reason || language || stateFilter);
  const totalPages = Math.max(1, Math.ceil(total / PER_PAGE));
  const rangeStart = total === 0 ? 0 : (page - 1) * PER_PAGE + 1;
  const rangeEnd = Math.min(total, page * PER_PAGE);

  const resetFilters = () => {
    setAwb("");
    setBrand("");
    setReason("");
    setLanguage("");
    setStateFilter("");
    setPage(1);
    void fetchInbox({
      awb: "",
      brand: "",
      reason: "",
      language: "",
      state: "",
      page: 1,
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-950">
            Shipment Inbox
          </h1>
          <p className="mt-1 text-[13px] text-zinc-500">
            <span className="font-mono font-medium text-zinc-800 tabular-nums">
              {total}
            </span>{" "}
            conversation{total === 1 ? "" : "s"} matching filters. Customer PII
            is masked.
          </p>
        </div>
        {hasFilters && (
          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex h-8 items-center gap-1.5 self-start rounded-md border border-zinc-200 bg-white px-2.5 text-[12px] font-medium text-zinc-600 transition-colors hover:bg-zinc-50 hover:text-zinc-950 sm:self-auto"
          >
            <RotateCcw className="h-3 w-3" />
            Reset filters
          </button>
        )}
      </div>

      {/* Linear-style view switcher tabs */}
      <div className="flex gap-1 overflow-x-auto border-b border-zinc-200">
        {STATE_TABS.map((tab) => {
          const active = stateFilter === tab.value;
          return (
            <button
              key={tab.value || "all"}
              type="button"
              onClick={() => {
                setStateFilter(tab.value);
                setPage(1);
                void fetchInbox({ state: tab.value, page: 1 });
              }}
              className={`relative whitespace-nowrap px-3 pb-2.5 pt-1 text-[12px] font-medium transition-colors ${
                active
                  ? "text-zinc-950"
                  : "text-zinc-500 hover:text-zinc-800"
              }`}
            >
              {tab.label}
              {active && (
                <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-zinc-950" />
              )}
            </button>
          );
        })}
      </div>

      {/* Filter toolbar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          void fetchInbox({ page: 1 });
        }}
        className="grid grid-cols-1 gap-2.5 rounded-lg border border-zinc-200 bg-white p-3 sm:grid-cols-2 lg:grid-cols-6"
      >
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-zinc-400" />
          <input
            placeholder="Search AWB..."
            value={awb}
            onChange={(e) => setAwb(e.target.value)}
            className="h-9 w-full rounded-md border border-zinc-300 bg-white pl-8 pr-3 text-[13px] text-zinc-950 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none focus:ring-1 focus:ring-zinc-900"
          />
        </div>
        <input
          placeholder="Brand slug..."
          aria-label="Filter by brand"
          value={brand}
          onChange={(e) => setBrand(e.target.value)}
          className="h-9 rounded-md border border-zinc-300 bg-white px-2.5 text-[13px] text-zinc-950 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none focus:ring-1 focus:ring-zinc-900"
        />
        <select
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          aria-label="Filter by NDR reason"
          className="h-9 rounded-md border border-zinc-300 bg-white px-2.5 text-[13px] text-zinc-800 focus:border-zinc-900 focus:outline-none focus:ring-1 focus:ring-zinc-900"
        >
          <option value="">All Reasons</option>
          <option value="CUSTOMER_NOT_REACHABLE">CUSTOMER_NOT_REACHABLE</option>
          <option value="ADDRESS_ISSUE">ADDRESS_ISSUE</option>
          <option value="FUTURE_DELIVERY_REQUESTED">
            FUTURE_DELIVERY_REQUESTED
          </option>
          <option value="CUSTOMER_REFUSED">CUSTOMER_REFUSED</option>
          <option value="COD_NOT_READY">COD_NOT_READY</option>
        </select>
        <select
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
          aria-label="Filter by language"
          className="h-9 rounded-md border border-zinc-300 bg-white px-2.5 text-[13px] text-zinc-800 focus:border-zinc-900 focus:outline-none focus:ring-1 focus:ring-zinc-900"
        >
          <option value="">All Languages</option>
          <option value="en">English</option>
          <option value="hi">Hindi</option>
          <option value="hinglish">Hinglish</option>
          <option value="ta">Tamil</option>
        </select>
        <select
          value={stateFilter}
          onChange={(e) => setStateFilter(e.target.value)}
          aria-label="Filter by state"
          className="h-9 rounded-md border border-zinc-300 bg-white px-2.5 text-[13px] text-zinc-800 focus:border-zinc-900 focus:outline-none focus:ring-1 focus:ring-zinc-900"
        >
          <option value="">All States</option>
          <option value="WAITING_FOR_CUSTOMER">WAITING_FOR_CUSTOMER</option>
          <option value="AWAITING_CONFIRMATION">AWAITING_CONFIRMATION</option>
          <option value="RESOLVED">RESOLVED</option>
          <option value="RTO_CONFIRMED">RTO_CONFIRMED</option>
          <option value="OPTED_OUT">OPTED_OUT</option>
          <option value="HUMAN_HANDOFF">HUMAN_HANDOFF</option>
          <option value="CLOSED">CLOSED</option>
        </select>
        <button
          type="submit"
          disabled={loading}
          className="h-9 rounded-md bg-zinc-950 px-4 text-[13px] font-medium text-white transition-colors hover:bg-zinc-800 disabled:opacity-50"
        >
          {loading ? "Searching..." : "Apply Filters"}
        </button>
      </form>

      {error && (
        <div className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <span>{error}</span>
        </div>
      )}

      {/* High-density table */}
      <div className="scrollbar-thin overflow-x-auto rounded-lg border border-zinc-200 bg-white">
        <table className="w-full text-left text-[13px]">
          <thead className="border-b border-zinc-200 bg-zinc-50 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
            <tr>
              <th className="px-4 py-2.5">AWB</th>
              <th className="px-4 py-2.5">Brand</th>
              <th className="px-4 py-2.5">Reason</th>
              <th className="px-4 py-2.5">Lang</th>
              <th className="px-4 py-2.5">State</th>
              <th className="px-4 py-2.5">Destination</th>
              <th className="px-4 py-2.5">Owner</th>
              <th className="px-4 py-2.5 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {loading && items.length === 0 ? (
              Array.from({ length: 6 }).map((_, i) => (
                <tr key={i}>
                  <td colSpan={8} className="px-4 py-3.5">
                    <div className="h-4 w-full animate-pulse rounded bg-zinc-100" />
                  </td>
                </tr>
              ))
            ) : items.length === 0 ? (
              <tr>
                <td
                  colSpan={8}
                  className="px-4 py-14 text-center text-[13px] text-zinc-500"
                >
                  No conversations match the current filters.
                </td>
              </tr>
            ) : (
              items.map((item) => (
                <tr
                  key={item.id}
                  className="transition-colors hover:bg-zinc-50/90"
                >
                  <td className="px-4 py-3 font-mono text-[12px] font-medium text-zinc-950">
                    {item.ndrEvent.shipment.awb}
                  </td>
                  <td className="px-4 py-3 text-zinc-700">
                    {item.ndrEvent.shipment.brand.name}
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px] text-zinc-600">
                    {item.ndrEvent.reasonCode}
                  </td>
                  <td className="px-4 py-3">
                    <span className="inline-flex rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase text-zinc-600">
                      {item.state?.detectedLanguage ?? "—"}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={item.state?.status ?? "UNKNOWN"} />
                  </td>
                  <td className="px-4 py-3 text-[12px] text-zinc-600 tabular-nums">
                    {item.ndrEvent.shipment.addressCity}{" "}
                    <span className="font-mono text-[11px] text-zinc-400">
                      {item.ndrEvent.shipment.addressPincode}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-[12px]">
                    {item.humanTakeoverActive ? (
                      <span className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-[11px] font-medium text-red-700">
                        Locked
                      </span>
                    ) : (
                      <span className="text-zinc-500">AI</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/ops/conversations/${item.id}`}
                      className="inline-flex h-7 items-center rounded border border-zinc-200 bg-white px-2.5 text-[12px] font-medium text-zinc-900 transition-colors hover:border-zinc-900"
                    >
                      Inspect
                    </Link>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {total > 0 && (
        <div className="flex flex-col items-start justify-between gap-2 text-[12px] text-zinc-500 sm:flex-row sm:items-center">
          <span className="tabular-nums">
            Showing{" "}
            <span className="font-mono font-medium text-zinc-800">
              {rangeStart}–{rangeEnd}
            </span>{" "}
            of{" "}
            <span className="font-mono font-medium text-zinc-800">{total}</span>
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1 || loading}
              onClick={() => void fetchInbox({ page: page - 1 })}
              className="h-8 rounded-md border border-zinc-300 bg-white px-3 text-[12px] font-medium text-zinc-800 transition-colors hover:bg-zinc-50 disabled:opacity-40"
            >
              Previous
            </button>
            <span className="font-mono text-[11px] text-zinc-600 tabular-nums">
              Page {page} of {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages || loading}
              onClick={() => void fetchInbox({ page: page + 1 })}
              className="h-8 rounded-md border border-zinc-300 bg-white px-3 text-[12px] font-medium text-zinc-800 transition-colors hover:bg-zinc-50 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
