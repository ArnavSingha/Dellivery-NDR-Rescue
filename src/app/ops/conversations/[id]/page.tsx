"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { StatusBadge } from "@/components/ops/status-badge";

interface DetailData {
  id: string;
  humanTakeoverActive: boolean;
  takenOverBy: string | null;
  totalCostInr: number;
  state: { status: string; detectedLanguage: string; reminderSentCount: number } | null;
  outcome: { outcomeType: string; tmsSynced: boolean; summary: string } | null;
  messages: Array<{
    id: string;
    direction: string;
    senderType: string;
    maskedContent: string;
    intent: string | null;
    createdAt: string;
  }>;
  tmsOperations: Array<{
    id: string;
    operationType: string;
    idempotencyKey: string;
    status: string;
    attemptCount: number;
    errorMessageRedacted: string | null;
  }>;
  ndrEvent: {
    reasonCode: string;
    courierRemark: string;
    shipment: {
      awb: string;
      codAmount: number;
      itemName: string;
      addressCity: string;
      addressPincode: string;
      brand: { name: string };
      timelineEvents: Array<{
        id: string;
        eventType: string;
        source: string;
        occurredAt: string;
      }>;
    };
  };
}

export default function ConversationDetailPage() {
  const params = useParams<{ id: string }>();
  const [data, setData] = useState<DetailData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const load = async () => {
    const key = sessionStorage.getItem("ops_api_key") ?? "";
    if (!key) {
      setError("Set your Ops API key on Overview first.");
      return;
    }
    setError(null);
    const res = await fetch(`/api/ops/conversations/${params.id}`, {
      headers: { "x-ops-api-key": key },
    });
    if (!res.ok) {
      setError(`Failed to load conversation (HTTP ${res.status})`);
      return;
    }
    setData((await res.json()) as DetailData);
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id]);

  const callAction = async (url: string) => {
    const key = sessionStorage.getItem("ops_api_key") ?? "";
    setActionMsg(null);
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "x-ops-api-key": key,
        "x-ops-operator": "ops-desk-ui",
      },
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      setActionMsg(body.error ?? `Action failed (HTTP ${res.status})`);
      return;
    }
    setActionMsg("Action completed.");
    await load();
  };

  if (error) {
    return (
      <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
        {error}
      </div>
    );
  }
  if (!data) {
    return <p className="text-sm text-slate-500">Loading conversation...</p>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Link href="/ops/inbox" className="text-xs text-blue-600 hover:underline">
            ← Back to Inbox
          </Link>
          <h1 className="mt-1 font-mono text-xl font-semibold">
            {data.ndrEvent.shipment.awb}
          </h1>
          <p className="text-sm text-slate-500">
            {data.ndrEvent.shipment.brand.name} · {data.ndrEvent.reasonCode} · ₹
            {data.ndrEvent.shipment.codAmount}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <StatusBadge status={data.state?.status ?? "UNKNOWN"} />
          {!data.humanTakeoverActive ? (
            <button
              onClick={() =>
                void callAction(`/api/ops/conversations/${data.id}/takeover`)
              }
              className="rounded-md bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700"
            >
              Take Over
            </button>
          ) : (
            <button
              onClick={() =>
                void callAction(`/api/ops/conversations/${data.id}/release`)
              }
              className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
            >
              Release to AI
            </button>
          )}
        </div>
      </div>

      {actionMsg && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-sm text-blue-800">
          {actionMsg}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <div className="rounded-xl border bg-white p-5 shadow-sm">
            <h2 className="mb-4 text-sm font-semibold">
              Conversation Transcript (PII Masked)
            </h2>
            <div className="space-y-3">
              {data.messages.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-lg p-3 text-sm ${
                    m.direction === "INBOUND"
                      ? "bg-slate-100 text-slate-900"
                      : "bg-blue-50 text-blue-950"
                  }`}
                >
                  <div className="mb-1 flex items-center justify-between text-xs text-slate-500">
                    <span className="font-medium">{m.senderType}</span>
                    <span>{m.intent ?? ""}</span>
                  </div>
                  <p>{m.maskedContent}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border bg-white p-5 shadow-sm">
            <h2 className="mb-4 text-sm font-semibold">TMS Operations</h2>
            {data.tmsOperations.length === 0 ? (
              <p className="text-sm text-slate-500">No TMS writes initiated.</p>
            ) : (
              <div className="space-y-3">
                {data.tmsOperations.map((op) => (
                  <div
                    key={op.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-xs"
                  >
                    <div>
                      <p className="font-semibold">{op.operationType}</p>
                      <p className="font-mono text-slate-500">
                        Key: {op.idempotencyKey.slice(0, 18)}… · Attempts:{" "}
                        {op.attemptCount}
                      </p>
                      {op.errorMessageRedacted && (
                        <p className="mt-1 text-rose-600">
                          {op.errorMessageRedacted}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge status={op.status} />
                      {op.status !== "SUCCEEDED" && (
                        <>
                          <button
                            onClick={() =>
                              void callAction(`/api/ops/operations/${op.id}/retry`)
                            }
                            className="rounded border px-2 py-1 hover:bg-slate-100"
                          >
                            Safe Retry
                          </button>
                          <button
                            onClick={() =>
                              void callAction(
                                `/api/ops/operations/${op.id}/reconcile`,
                              )
                            }
                            className="rounded border px-2 py-1 hover:bg-slate-100"
                          >
                            Reconcile
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="space-y-4">
          <div className="rounded-xl border bg-white p-5 shadow-sm">
            <h2 className="mb-3 text-sm font-semibold">Shipment Timeline</h2>
            <ol className="space-y-2 border-l border-slate-200 pl-3 text-xs">
              {data.ndrEvent.shipment.timelineEvents.map((ev) => (
                <li key={ev.id}>
                  <p className="font-medium text-slate-800">{ev.eventType}</p>
                  <p className="text-slate-500">
                    {ev.source} · {new Date(ev.occurredAt).toLocaleString()}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </div>
  );
}
