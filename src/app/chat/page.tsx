"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  CheckCheck,
  RefreshCw,
  Send,
  ShieldCheck,
} from "lucide-react";

interface ChatMessage {
  id: string;
  direction: "INBOUND" | "OUTBOUND" | "SYSTEM";
  text: string;
  createdAt?: string;
  failed?: boolean;
}

interface ChatSession {
  active: boolean;
  mode: string;
  awb: string;
  brand: string;
  itemName: string;
  codAmount: number;
  reasonCode: string;
  status: string;
  language: string;
  messages: ChatMessage[];
}

const REASONS = [
  {
    code: "CUSTOMER_NOT_REACHABLE",
    label: "Not Reachable",
    hint: "Schedule a re-attempt date and slot",
  },
  {
    code: "ADDRESS_ISSUE",
    label: "Address Issue",
    hint: "Collect landmark and 6-digit pincode",
  },
  {
    code: "FUTURE_DELIVERY_REQUESTED",
    label: "Future Date",
    hint: "Validate window (today +3d, no Sundays)",
  },
  {
    code: "CUSTOMER_REFUSED",
    label: "Refused",
    hint: "Confirm RTO or capture recovery reason",
  },
  {
    code: "COD_NOT_READY",
    label: "COD Not Ready",
    hint: "Offer prepaid switch or reschedule",
  },
];

const LANGUAGES: Array<{ code: "" | "en" | "hi" | "ta"; label: string }> = [
  { code: "", label: "Auto" },
  { code: "en", label: "EN" },
  { code: "hi", label: "HI" },
  { code: "ta", label: "TA" },
];

const QUICK_REPLIES_BY_REASON: Record<string, string[]> = {
  CUSTOMER_NOT_REACHABLE: [
    "Tomorrow morning",
    "Kal shaam bhej do",
    "Yes, correct",
    "STOP",
  ],
  ADDRESS_ISSUE: [
    "Near Metro Gate 2, 560038",
    "Yes, update address",
    "Haan sahi hai",
    "STOP",
  ],
  FUTURE_DELIVERY_REQUESTED: [
    "Day after tomorrow evening",
    "Kal morning slot",
    "Yes, confirm",
    "STOP",
  ],
  CUSTOMER_REFUSED: [
    "Cancel the order",
    "No don't cancel it",
    "Yes, return it",
    "STOP",
  ],
  COD_NOT_READY: [
    "Pay online instead",
    "Tomorrow afternoon",
    "I don't want prepaid",
    "STOP",
  ],
};

const TERMINAL_STATES = new Set([
  "RESOLVED",
  "RTO_CONFIRMED",
  "OPTED_OUT",
  "HUMAN_HANDOFF",
  "CLOSED",
]);

function formatTime(iso?: string): string {
  const date = iso ? new Date(iso) : new Date();
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export default function CustomerChatPage() {
  const [session, setSession] = useState<ChatSession | null>(null);
  const [selectedReason, setSelectedReason] = useState("CUSTOMER_NOT_REACHABLE");
  const [selectedLang, setSelectedLang] = useState<"" | "en" | "hi" | "ta">("");
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [session?.messages, sending]);

  const startDemo = async (
    reasonCode = selectedReason,
    lang: "" | "en" | "hi" | "ta" = selectedLang,
  ) => {
    setStarting(true);
    setError(null);
    try {
      const res = await fetch("/api/chat/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reasonCode,
          preferredLanguage: lang || null,
        }),
      });
      if (!res.ok) throw new Error("Failed to start demo conversation");
      const data = (await res.json()) as ChatSession;
      setSession(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start chat");
    } finally {
      setStarting(false);
    }
  };

  const loadSession = async () => {
    setStarting(true);
    setError(null);
    try {
      const res = await fetch("/api/chat/session");
      if (res.ok) {
        setSession((await res.json()) as ChatSession);
      } else if (res.status === 404 || res.status === 401) {
        await startDemo("CUSTOMER_NOT_REACHABLE");
      } else {
        throw new Error(`Unable to connect (HTTP ${res.status})`);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to connect to chat service",
      );
    } finally {
      setStarting(false);
    }
  };

  useEffect(() => {
    void loadSession();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || !session || sending || isTerminal) return;
    setInput("");
    setSending(true);
    setError(null);

    const localId = `local-${Date.now()}`;
    const optimistic: ChatMessage = {
      id: localId,
      direction: "INBOUND",
      text,
      createdAt: new Date().toISOString(),
    };
    setSession((prev) =>
      prev ? { ...prev, messages: [...prev.messages, optimistic] } : prev,
    );

    try {
      const res = await fetch("/api/chat/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        status: string;
        language: string;
        messages: Array<{ text: string }>;
      };
      setSession((prev) =>
        prev
          ? {
              ...prev,
              status: data.status,
              language: data.language,
              messages: [
                ...prev.messages,
                ...data.messages.map((m, i) => ({
                  id: `reply-${Date.now()}-${i}`,
                  direction: "OUTBOUND" as const,
                  text: m.text,
                  createdAt: new Date().toISOString(),
                })),
              ],
            }
          : prev,
      );
    } catch (err) {
      setSession((prev) =>
        prev
          ? {
              ...prev,
              messages: prev.messages.map((m) =>
                m.id === localId ? { ...m, failed: true } : m,
              ),
            }
          : prev,
      );
      setError(err instanceof Error ? err.message : "Failed to send message");
    } finally {
      setSending(false);
    }
  };

  const isTerminal = session ? TERMINAL_STATES.has(session.status) : false;
  const quickReplies =
    QUICK_REPLIES_BY_REASON[session?.reasonCode ?? selectedReason] ??
    QUICK_REPLIES_BY_REASON.CUSTOMER_NOT_REACHABLE ??
    [];

  return (
    <div className="min-h-screen bg-[#fafafa] text-zinc-950">
      <div className="mx-auto flex min-h-screen max-w-6xl flex-col lg:flex-row lg:items-center lg:justify-center lg:gap-10 lg:px-6 lg:py-8">
        {/* Desktop Studio Control Panel */}
        <aside className="hidden w-80 shrink-0 flex-col gap-5 lg:flex">
          <div>
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 text-[12px] font-medium text-zinc-500 transition-colors hover:text-zinc-950"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Home
            </Link>
            <h1 className="mt-4 text-xl font-semibold tracking-tight text-zinc-950">
              Customer Rescue Chat
            </h1>
            <p className="mt-1.5 text-[13px] leading-relaxed text-zinc-500">
              Live synthetic session connected to{" "}
              <code className="font-mono text-[11px] text-zinc-700">
                ConversationOrchestrator
              </code>
              . Pick a scenario to test any NDR workflow.
            </p>
          </div>

          {/* Clickable Scenario Cards */}
          <div className="rounded-lg border border-zinc-200 bg-white p-3">
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                Scenario
              </span>
              <div className="flex items-center gap-1">
                {LANGUAGES.map((l) => (
                  <button
                    key={l.code || "auto"}
                    type="button"
                    onClick={() => setSelectedLang(l.code)}
                    className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-medium transition-colors ${
                      selectedLang === l.code
                        ? "bg-zinc-950 text-white"
                        : "bg-zinc-100 text-zinc-600 hover:text-zinc-950"
                    }`}
                  >
                    {l.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1">
              {REASONS.map((r) => {
                const active = selectedReason === r.code;
                return (
                  <button
                    key={r.code}
                    type="button"
                    disabled={starting}
                    onClick={() => {
                      setSelectedReason(r.code);
                      void startDemo(r.code, selectedLang);
                    }}
                    className={`w-full rounded-md border px-2.5 py-2 text-left transition-colors ${
                      active
                        ? "border-zinc-900 bg-zinc-50"
                        : "border-transparent hover:bg-zinc-50"
                    }`}
                  >
                    <p className="text-[12px] font-medium text-zinc-950">
                      {r.label}
                    </p>
                    <p className="text-[11px] text-zinc-500">{r.hint}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Live Session State */}
          <div className="rounded-lg border border-zinc-200 bg-white p-4">
            <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
              Live Session
            </p>
            <dl className="mt-3 space-y-2 text-[12px]">
              <div className="flex justify-between gap-2">
                <dt className="text-zinc-500">AWB</dt>
                <dd className="font-mono font-medium text-zinc-950">
                  {session?.awb ?? "—"}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-zinc-500">Brand</dt>
                <dd className="font-medium text-zinc-900">
                  {session?.brand ?? "—"}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-zinc-500">COD Amount</dt>
                <dd className="font-mono tabular-nums text-zinc-900">
                  {session ? `₹${session.codAmount}` : "—"}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-zinc-500">Language</dt>
                <dd className="font-mono uppercase text-zinc-900">
                  {session?.language ?? "—"}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-zinc-500">State</dt>
                <dd className="font-mono text-[11px] font-medium text-zinc-950">
                  {session?.status ?? "—"}
                </dd>
              </div>
            </dl>
          </div>

          <Link
            href="/ops"
            className="inline-flex h-9 items-center justify-between rounded-md border border-zinc-300 bg-white px-3.5 text-[13px] font-medium text-zinc-900 transition-colors hover:bg-zinc-50"
          >
            <span>Open Ops Desk Console</span>
            <ArrowUpRight className="h-3.5 w-3.5 text-zinc-400" />
          </Link>
        </aside>

        {/* Mobile-first WhatsApp-authentic Chat Frame */}
        <div className="mx-auto flex h-screen w-full max-w-[430px] flex-col overflow-hidden bg-white sm:h-[790px] sm:rounded-xl sm:border sm:border-zinc-200 sm:shadow-sm lg:mx-0">
          {/* Header */}
          <header className="flex items-center justify-between bg-[#075e54] px-4 py-3 text-white">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-[13px] font-semibold">
                D
              </div>
              <div>
                <p className="text-[13px] font-semibold leading-tight">
                  Dellivery Rescue
                </p>
                <p className="text-[11px] text-emerald-100 tabular-nums">
                  {session
                    ? `${session.awb} · ${session.language.toUpperCase()} · Demo`
                    : error
                      ? "Connection failed"
                      : "Connecting..."}
                </p>
              </div>
            </div>
            <Link
              href="/ops"
              className="rounded border border-white/25 px-2.5 py-1 text-[11px] font-medium text-white transition-colors hover:bg-white/10"
            >
              Ops Desk
            </Link>
          </header>

          {/* Compact Mobile Scenario Controls */}
          <div className="flex flex-wrap items-center gap-1.5 border-b border-zinc-200 bg-white px-3 py-2 text-[12px] lg:hidden">
            <select
              aria-label="Select NDR Scenario"
              value={selectedReason}
              onChange={(e) => setSelectedReason(e.target.value)}
              className="h-7 rounded border border-zinc-300 bg-white px-1.5 text-[12px] text-zinc-800 focus:border-zinc-900 focus:outline-none"
            >
              {REASONS.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.label}
                </option>
              ))}
            </select>
            <select
              aria-label="Initial Language"
              value={selectedLang}
              onChange={(e) =>
                setSelectedLang(e.target.value as "" | "en" | "hi" | "ta")
              }
              className="h-7 rounded border border-zinc-300 bg-white px-1.5 text-[12px] text-zinc-800 focus:border-zinc-900 focus:outline-none"
            >
              <option value="">Auto</option>
              <option value="en">English</option>
              <option value="hi">Hindi</option>
              <option value="ta">Tamil</option>
            </select>
            <button
              type="button"
              onClick={() => void startDemo(selectedReason, selectedLang)}
              disabled={starting}
              className="ml-auto inline-flex h-7 items-center gap-1 rounded bg-zinc-950 px-2.5 text-[11px] font-medium text-white transition-colors hover:bg-zinc-800 disabled:opacity-50"
            >
              <RefreshCw className="h-3 w-3" />
              New Demo
            </button>
          </div>

          {/* Delivery Context Strip */}
          {session && (
            <div className="flex items-center justify-between border-b border-zinc-200 bg-zinc-50 px-3 py-1.5 text-[11px] text-zinc-700">
              <span className="flex items-center gap-1 truncate">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                <span className="truncate">
                  {session.brand} · {session.itemName} · ₹{session.codAmount} COD
                </span>
              </span>
              <button
                type="button"
                onClick={() => void startDemo(selectedReason, selectedLang)}
                disabled={starting}
                aria-label="Restart demo"
                className="ml-2 hidden shrink-0 items-center gap-1 rounded border border-zinc-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-zinc-700 hover:border-zinc-900 lg:inline-flex"
              >
                <RefreshCw
                  className={`h-2.5 w-2.5 ${starting ? "animate-spin" : ""}`}
                />
                Reset
              </button>
            </div>
          )}

          {/* Transcript */}
          <div className="chat-wallpaper scrollbar-thin flex-1 space-y-2 overflow-y-auto px-3 py-4">
            {error && (
              <div className="flex items-center justify-between gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-800">
                <span>{error}</span>
                {!session && (
                  <button
                    type="button"
                    onClick={() => void loadSession()}
                    disabled={starting}
                    className="shrink-0 rounded border border-red-300 bg-white px-2 py-0.5 text-[11px] font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                  >
                    Retry
                  </button>
                )}
              </div>
            )}
            {session?.messages.map((m) => {
              const isCustomer = m.direction === "INBOUND";
              return (
                <div
                  key={m.id}
                  className={`flex ${isCustomer ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`max-w-[84%] rounded-lg px-3 py-2 text-[13px] shadow-sm ${
                      isCustomer
                        ? "rounded-tr-none bg-[#d9fdd3] text-zinc-900"
                        : "rounded-tl-none border border-zinc-200/70 bg-white text-zinc-900"
                    }`}
                  >
                    <p className="whitespace-pre-wrap leading-snug">{m.text}</p>
                    <div className="mt-1 flex items-center justify-end gap-1 text-[10px] text-zinc-500 tabular-nums">
                      <span>{formatTime(m.createdAt)}</span>
                      {isCustomer && m.failed ? (
                        <span className="font-medium text-red-600">Failed</span>
                      ) : (
                        isCustomer && (
                          <CheckCheck className="h-3 w-3 text-[#53bdeb]" />
                        )
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
            {sending && (
              <div className="flex justify-start">
                <div className="rounded-lg rounded-tl-none border border-zinc-200/70 bg-white px-3.5 py-2.5 shadow-sm">
                  <div className="flex items-center gap-1">
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-zinc-400 [animation-delay:-0.2s]" />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-zinc-400 [animation-delay:-0.1s]" />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-zinc-400" />
                  </div>
                </div>
              </div>
            )}
            {isTerminal && (
              <div className="pt-2 text-center">
                <span className="inline-block rounded-md border border-zinc-300 bg-white/95 px-2.5 py-1 font-mono text-[10px] font-medium text-zinc-700">
                  {session?.status}
                </span>
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          {/* Scenario-aware Quick Replies */}
          <div className="scrollbar-thin flex gap-1.5 overflow-x-auto border-t border-zinc-200 bg-white px-3 py-2">
            {quickReplies.map((qr) => (
              <button
                key={qr}
                type="button"
                onClick={() => void sendMessage(qr)}
                disabled={sending || !session || isTerminal}
                className="whitespace-nowrap rounded-full border border-zinc-300 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 transition-colors hover:border-zinc-900 hover:text-zinc-950 disabled:opacity-40"
              >
                {qr}
              </button>
            ))}
          </div>

          {/* Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage();
            }}
            className="flex items-center gap-2 border-t border-zinc-200 bg-zinc-100 px-3 py-2.5"
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={sending || isTerminal}
              placeholder={
                isTerminal
                  ? "Conversation ended. Start a new demo to continue."
                  : "Reply in English, Hindi, Hinglish, or Tamil..."
              }
              aria-label="Message input"
              className="h-9 flex-1 rounded-full border border-zinc-300 bg-white px-4 text-[13px] text-zinc-950 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none disabled:bg-zinc-50 disabled:text-zinc-500"
            />
            <button
              type="submit"
              disabled={sending || !input.trim() || isTerminal}
              aria-label="Send message"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#075e54] text-white transition-colors hover:bg-[#064e46] disabled:opacity-40"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
