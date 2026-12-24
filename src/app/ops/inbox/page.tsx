"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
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

export default function OpsInboxPage() {
  const [awb, setAwb] = useState("");
  const [reason, setReason] = useState("");
  const [language, setLanguage] = useState("");
  const [stateFilter, setStateFilter] = useState("");
  const [items, setItems] = useState<InboxItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchInbox = async () => {
    const key = sessionStorage.getItem("ops_api_key") ?? "";
    if (!key) {
      setError("Set your Ops API key on the Overview page first.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (awb.trim()) qs.set("awb", awb.trim());
      if (reason) qs.set("reason", reason);
      if (language) qs.set("language", language);
      if (stateFilter) qs.set("state", stateFilter);

      const res = await fetch(`/api/ops/inbox?${qs.toString()}`, {
        headers: { "x-ops-api-key": key },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { total: number; items: InboxItem[] };
      setItems(data.items);
      setTotal(data.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load inbox");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchInbox();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          Shipment Inbox
        </h1>
        <p className="text-sm text-slate-500">
          {total} conversations matching filters (customer PII masked).
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 rounded-xl border bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-5">
        <input
          placeholder="Search AWB..."
          value={awb}
          onChange={(e) => setAwb(e.target.value)}
          className="h-9 rounded-md border border-slate-300 px-3 text-sm"
        />
        <select
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="h-9 rounded-md border border-slate-300 px-2 text-sm"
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
          className="h-9 rounded-md border border-slate-300 px-2 text-sm"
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
          className="h-9 rounded-md border border-slate-300 px-2 text-sm"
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
          onClick={() => void fetchInbox()}
          disabled={loading}
          className="h-9 rounded-md bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {loading ? "Searching..." : "Apply Filters"}
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border bg-white shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="border-b bg-slate-50 text-xs font-semibold uppercase text-slate-500">
            <tr>
              <th className="px-4 py-3">AWB</th>
              <th className="px-4 py-3">Brand</th>
              <th className="px-4 py-3">Reason</th>
              <th className="px-4 py-3">Lang</th>
              <th className="px-4 py-3">State</th>
              <th className="px-4 py-3">City / Pin</th>
              <th className="px-4 py-3">Takeover</th>
              <th className="px-4 py-3">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {items.length === 0 ? (
              <tr>
                <td
                  colSpan={8}
                  className="px-4 py-10 text-center text-slate-500"
                >
                  No conversations found.
                </td>
              </tr>
            ) : (
              items.map((item) => (
                <tr key={item.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-mono text-xs font-medium">
                    {item.ndrEvent.shipment.awb}
                  </td>
                  <td className="px-4 py-3">
                    {item.ndrEvent.shipment.brand.name}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {item.ndrEvent.reasonCode}
                  </td>
                  <td className="px-4 py-3 uppercase text-xs">
                    {item.state?.detectedLanguage ?? "—"}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={item.state?.status ?? "UNKNOWN"} />
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    {item.ndrEvent.shipment.addressCity} /{" "}
                    {item.ndrEvent.shipment.addressPincode}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {item.humanTakeoverActive ? (
                      <span className="font-semibold text-rose-600">Locked</span>
                    ) : (
                      <span className="text-slate-400">AI</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <Link
                      href={`/ops/conversations/${item.id}`}
                      className="text-xs font-medium text-blue-600 hover:underline"
                    >
                      Inspect →
                    </Link>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
