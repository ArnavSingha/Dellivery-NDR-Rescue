"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { AlertCircle, ArrowLeft, Check, Copy, RefreshCw } from "lucide-react";
import { StatusBadge } from "@/components/ops/status-badge";

interface DetailData {
  id: string;
  humanTakeoverActive: boolean;
  takenOverBy: string | null;
  totalCostInr: number;
  state: {
    status: string;
    detectedLanguage: string;
    reminderSentCount: number;
  } | null;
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

function timelineDotColor(eventType: string): string {
  if (eventType.includes("TAKEOVER_LOCKED") || eventType.includes("OPT_OUT")) {
    return "bg-red-500";
  }
  if (
    eventType.includes("SUCCEEDED") ||
    eventType.includes("VERIFIED") ||
    eventType.includes("RELEASED")
  ) {
    return "bg-emerald-500";
  }
  if (eventType.includes("CONFIRM")) return "bg-amber-500";
  return "bg-zinc-400";
}

export default function ConversationDetailPage() {
  const params = useParams<{ id: string }>();
  const [data, setData] = useState<DetailData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [actionLoading, setActionLoading] = useState<boolean>(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/ops/conversations/${params.id}`, {
        credentials: "same-origin",
      });
      if (res.status === 401) {
        setError("Sign in with your Ops API key on the Overview page first.");
        return;
      }
      if (!res.ok) {
        setError(`Failed to load conversation (HTTP ${res.status})`);
        return;
      }
      setData((await res.json()) as DetailData);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load conversation",
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id]);

  const callAction = async (url: string) => {
    setActionLoading(true);
    setActionMsg(null);
    try {
      const res = await fetch(url, {
        method: "POST",
        credentials: "same-origin",
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setActionMsg({
          type: "error",
          text: body.error ?? `Action failed (HTTP ${res.status})`,
        });
        return;
      }
      setActionMsg({ type: "success", text: "Action completed." });
      await load();
    } catch (err) {
      setActionMsg({
        type: "error",
        text: err instanceof Error ? err.message : "Action failed.",
      });
    } finally {
      setActionLoading(false);
    }
  };

  const copyKey = async (id: string, keyValue: string) => {
    try {
      await navigator.clipboard.writeText(keyValue);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  };

  if (error) {
    return (
      <div className="space-y-3">
        <div className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 p-4 text-[13px] text-red-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <span>{error}</span>
        </div>
        <div className="flex items-center gap-3">
          <Link
            href="/ops/inbox"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-300 bg-white px-3 text-[12px] font-medium text-zinc-800 transition-colors hover:bg-zinc-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Inbox
          </Link>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex h-8 items-center rounded-md bg-zinc-950 px-3 text-[12px] font-medium text-white transition-colors hover:bg-zinc-800 disabled:opacity-50"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="space-y-4">
        <div className="h-16 animate-pulse rounded-lg border border-zinc-200 bg-white" />
        <div className="grid gap-5 lg:grid-cols-3">
          <div className="h-96 animate-pulse rounded-lg border border-zinc-200 bg-white lg:col-span-2" />
          <div className="h-72 animate-pulse rounded-lg border border-zinc-200 bg-white" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-zinc-200 pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Link
            href="/ops/inbox"
            className="inline-flex items-center gap-1 text-[12px] font-medium text-zinc-500 transition-colors hover:text-zinc-950"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Inbox
          </Link>
          <div className="mt-1.5 flex flex-wrap items-center gap-2.5">
            <h1 className="font-mono text-xl font-semibold tracking-tight text-zinc-950">
              {data.ndrEvent.shipment.awb}
            </h1>
            <StatusBadge status={data.state?.status ?? "UNKNOWN"} />
          </div>
          <p className="mt-1 text-[13px] text-zinc-500 tabular-nums">
            {data.ndrEvent.shipment.brand.name} ·{" "}
            <span className="font-mono text-[12px] text-zinc-600">
              {data.ndrEvent.reasonCode}
            </span>{" "}
            · ₹{data.ndrEvent.shipment.codAmount} COD
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            aria-label="Refresh conversation"
            className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-zinc-300 bg-white text-zinc-600 transition-colors hover:bg-zinc-50 hover:text-zinc-950 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
            />
          </button>
          {!data.humanTakeoverActive ? (
            <button
              type="button"
              disabled={actionLoading}
              onClick={() =>
                void callAction(`/api/ops/conversations/${data.id}/takeover`)
              }
              className="h-9 rounded-md border border-red-200 bg-red-600 px-3.5 text-[13px] font-medium text-white transition-colors hover:bg-red-700 disabled:opacity-50"
            >
              Take Over
            </button>
          ) : (
            <button
              type="button"
              disabled={actionLoading}
              onClick={() =>
                void callAction(`/api/ops/conversations/${data.id}/release`)
              }
              className="h-9 rounded-md bg-zinc-950 px-3.5 text-[13px] font-medium text-white transition-colors hover:bg-zinc-800 disabled:opacity-50"
            >
              Release to AI
            </button>
          )}
        </div>
      </div>

      {actionMsg && (
        <div
          className={`rounded-lg border px-4 py-2.5 text-[13px] ${
            actionMsg.type === "error"
              ? "border-red-200 bg-red-50 text-red-800"
              : "border-zinc-200 bg-zinc-100 text-zinc-900"
          }`}
        >
          {actionMsg.text}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          {/* Transcript */}
          <div className="rounded-lg border border-zinc-200 bg-white">
            <div className="flex items-center justify-between border-b border-zinc-100 px-5 py-3.5">
              <h2 className="text-[13px] font-semibold text-zinc-950">
                Conversation Transcript
              </h2>
              <span className="rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                PII Masked
              </span>
            </div>
            <div className="space-y-3 p-5">
              {data.messages.length === 0 ? (
                <p className="text-[13px] text-zinc-500">
                  No messages recorded yet.
                </p>
              ) : (
                data.messages.map((m) => {
                  const isInbound = m.direction === "INBOUND";
                  return (
                    <div
                      key={m.id}
                      className={`flex ${isInbound ? "justify-start" : "justify-end"}`}
                    >
                      <div
                        className={`w-full max-w-[88%] rounded-lg border px-3.5 py-2.5 text-[13px] ${
                          isInbound
                            ? "border-zinc-200 bg-zinc-50 text-zinc-900"
                            : "border-zinc-200 bg-white text-zinc-950"
                        }`}
                      >
                        <div className="mb-1 flex items-center justify-between gap-2 text-[10px] text-zinc-500">
                          <span className="font-semibold uppercase tracking-wider">
                            {m.senderType}
                          </span>
                          <div className="flex items-center gap-2">
                            {m.intent && (
                              <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] text-zinc-600">
                                {m.intent}
                              </span>
                            )}
                            <span className="tabular-nums text-zinc-400">
                              {new Date(m.createdAt).toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </span>
                          </div>
                        </div>
                        <p className="whitespace-pre-wrap leading-relaxed">
                          {m.maskedContent}
                        </p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* TMS Operations */}
          <div className="rounded-lg border border-zinc-200 bg-white">
            <div className="flex items-center justify-between border-b border-zinc-100 px-5 py-3.5">
              <h2 className="text-[13px] font-semibold text-zinc-950">
                TMS Operations
              </h2>
              <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
                {data.tmsOperations.length} total
              </span>
            </div>
            <div className="p-5">
              {data.tmsOperations.length === 0 ? (
                <p className="text-[13px] text-zinc-500">
                  No TMS writes initiated.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {data.tmsOperations.map((op) => (
                    <div
                      key={op.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-zinc-200 bg-zinc-50/50 p-3.5 text-[12px]"
                    >
                      <div className="min-w-0">
                        <p className="font-mono font-semibold text-zinc-950">
                          {op.operationType}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[11px] text-zinc-500">
                          <span className="truncate">
                            Key: {op.idempotencyKey.slice(0, 18)}…
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              void copyKey(op.id, op.idempotencyKey)
                            }
                            aria-label="Copy idempotency key"
                            className="inline-flex items-center text-zinc-400 hover:text-zinc-900"
                          >
                            {copiedId === op.id ? (
                              <Check className="h-3 w-3 text-emerald-600" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                          </button>
                          <span className="tabular-nums">
                            · Attempts: {op.attemptCount}
                          </span>
                        </div>
                        {op.errorMessageRedacted && (
                          <p className="mt-1.5 text-[12px] text-red-700">
                            {op.errorMessageRedacted}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <StatusBadge status={op.status} />
                        {op.status !== "SUCCEEDED" && (
                          <>
                            <button
                              type="button"
                              disabled={actionLoading}
                              onClick={() =>
                                void callAction(
                                  `/api/ops/operations/${op.id}/retry`,
                                )
                              }
                              className="h-7 rounded border border-zinc-300 bg-white px-2.5 text-[11px] font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
                            >
                              Safe Retry
                            </button>
                            <button
                              type="button"
                              disabled={actionLoading}
                              onClick={() =>
                                void callAction(
                                  `/api/ops/operations/${op.id}/reconcile`,
                                )
                              }
                              className="h-7 rounded border border-zinc-300 bg-white px-2.5 text-[11px] font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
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
        </div>

        {/* Sticky right rail */}
        <div className="space-y-5 lg:sticky lg:top-6 lg:self-start">
          {data.outcome && (
            <div className="rounded-lg border border-zinc-200 bg-white p-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[13px] font-semibold text-zinc-950">
                  Outcome
                </h2>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                    data.outcome.tmsSynced
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : "border-amber-200 bg-amber-50 text-amber-800"
                  }`}
                >
                  {data.outcome.tmsSynced ? "TMS Verified" : "Sync Pending"}
                </span>
              </div>
              <p className="mt-2 font-mono text-[12px] font-medium text-zinc-900">
                {data.outcome.outcomeType}
              </p>
              <p className="mt-1 text-[12px] leading-relaxed text-zinc-600">
                {data.outcome.summary}
              </p>
            </div>
          )}

          <div className="rounded-lg border border-zinc-200 bg-white p-5">
            <h2 className="text-[13px] font-semibold text-zinc-950">
              Shipment Summary
            </h2>
            <dl className="mt-3 space-y-2.5 text-[12px]">
              <div className="flex justify-between gap-2">
                <dt className="text-zinc-500">Item</dt>
                <dd className="text-right font-medium text-zinc-900">
                  {data.ndrEvent.shipment.itemName}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-zinc-500">Destination</dt>
                <dd className="text-right font-medium text-zinc-900 tabular-nums">
                  {data.ndrEvent.shipment.addressCity} ·{" "}
                  {data.ndrEvent.shipment.addressPincode}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-zinc-500">Language</dt>
                <dd className="font-mono uppercase text-zinc-900">
                  {data.state?.detectedLanguage ?? "—"}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-zinc-500">Reminders</dt>
                <dd className="font-mono tabular-nums text-zinc-900">
                  {data.state?.reminderSentCount ?? 0} / 1
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-zinc-500">Measured Cost</dt>
                <dd className="font-mono tabular-nums text-zinc-900">
                  ₹{data.totalCostInr.toFixed(2)}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-zinc-500">Control</dt>
                <dd className="font-medium text-zinc-900">
                  {data.humanTakeoverActive
                    ? `Human (${data.takenOverBy ?? "ops"})`
                    : "AI Agent"}
                </dd>
              </div>
            </dl>
          </div>

          <div className="rounded-lg border border-zinc-200 bg-white p-5">
            <h2 className="text-[13px] font-semibold text-zinc-950">
              Shipment Timeline
            </h2>
            <ol className="mt-4 space-y-3 border-l border-zinc-200 pl-3.5 text-[12px]">
              {data.ndrEvent.shipment.timelineEvents.map((ev) => (
                <li key={ev.id} className="relative">
                  <span
                    className={`absolute -left-[17px] top-1.5 h-1.5 w-1.5 rounded-full ${timelineDotColor(ev.eventType)}`}
                  />
                  <p className="font-mono text-[11px] font-medium text-zinc-900">
                    {ev.eventType}
                  </p>
                  <p className="mt-0.5 text-[11px] text-zinc-500 tabular-nums">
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
