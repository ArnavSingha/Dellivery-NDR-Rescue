"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { RefreshCw, Send, ShieldCheck } from "lucide-react";

interface ChatMessage {
  id: string;
  direction: "INBOUND" | "OUTBOUND" | "SYSTEM";
  text: string;
  createdAt?: string;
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
  { code: "CUSTOMER_NOT_REACHABLE", label: "Not Reachable" },
  { code: "ADDRESS_ISSUE", label: "Address Issue" },
  { code: "FUTURE_DELIVERY_REQUESTED", label: "Future Date" },
  { code: "CUSTOMER_REFUSED", label: "Refused" },
  { code: "COD_NOT_READY", label: "COD Not Ready" },
];

const QUICK_REPLIES = [
  "Tomorrow morning",
  "Kal shaam bhej do",
  "Yes, correct",
  "Haan sahi hai",
  "Pay online instead",
  "STOP",
];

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

  const startDemo = async (reasonCode = selectedReason) => {
    setStarting(true);
    setError(null);
    try {
      const res = await fetch("/api/chat/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reasonCode,
          preferredLanguage: selectedLang || null,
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

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/chat/session");
      if (res.ok) {
        setSession((await res.json()) as ChatSession);
      } else {
        await startDemo("CUSTOMER_NOT_REACHABLE");
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || !session || sending) return;
    setInput("");
    setSending(true);
    setError(null);

    const optimistic: ChatMessage = {
      id: `local-${Date.now()}`,
      direction: "INBOUND",
      text,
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
                })),
              ],
            }
          : prev,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send message");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 py-0 sm:py-6">
      <div className="mx-auto flex h-screen max-w-md flex-col overflow-hidden bg-[#efeae2] shadow-xl sm:h-[820px] sm:rounded-2xl sm:border">
        {/* WhatsApp-style Header */}
        <header className="flex items-center justify-between bg-[#075e54] px-4 py-3 text-white">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-500 font-semibold">
              D
            </div>
            <div>
              <p className="text-sm font-semibold leading-tight">
                Dellivery Rescue
              </p>
              <p className="text-[11px] text-emerald-100">
                {session
                  ? `${session.awb} · ${session.language.toUpperCase()} · Demo Mode`
                  : "Connecting..."}
              </p>
            </div>
          </div>
          <Link
            href="/ops"
            className="rounded-md bg-white/15 px-2.5 py-1 text-[11px] font-medium hover:bg-white/25"
          >
            Ops Desk
          </Link>
        </header>

        {/* Scenario Bar */}
        <div className="flex flex-wrap items-center gap-1.5 border-b bg-white px-3 py-2 text-xs">
          <select
            aria-label="Select NDR Scenario"
            value={selectedReason}
            onChange={(e) => setSelectedReason(e.target.value)}
            className="h-7 rounded border border-slate-300 px-1.5 text-xs"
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
            className="h-7 rounded border border-slate-300 px-1.5 text-xs"
          >
            <option value="">Auto (null)</option>
            <option value="en">English</option>
            <option value="hi">Hindi</option>
            <option value="ta">Tamil</option>
          </select>
          <button
            onClick={() => void startDemo(selectedReason)}
            disabled={starting}
            className="ml-auto inline-flex h-7 items-center gap-1 rounded bg-emerald-600 px-2.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <RefreshCw className="h-3 w-3" />
            New Demo
          </button>
        </div>

        {/* Delivery Context Banner */}
        {session && (
          <div className="flex items-center justify-between bg-emerald-50 px-3 py-1.5 text-[11px] text-emerald-900 border-b border-emerald-100">
            <span>
              <ShieldCheck className="mr-1 inline h-3.5 w-3.5" />
              {session.brand} · {session.itemName} · ₹{session.codAmount} COD
            </span>
            <span className="rounded bg-white px-1.5 py-0.5 font-medium text-emerald-800">
              {session.status}
            </span>
          </div>
        )}

        {/* Messages */}
        <div className="flex-1 space-y-2.5 overflow-y-auto px-3 py-4">
          {error && (
            <div className="rounded-lg bg-rose-100 px-3 py-2 text-xs text-rose-800">
              {error}
            </div>
          )}
          {session?.messages.map((m) => (
            <div
              key={m.id}
              className={`flex ${
                m.direction === "INBOUND" ? "justify-end" : "justify-start"
              }`}
            >
              <div
                className={`max-w-[82%] rounded-xl px-3.5 py-2 text-sm shadow-sm ${
                  m.direction === "INBOUND"
                    ? "rounded-tr-none bg-[#d9fdd3] text-slate-900"
                    : "rounded-tl-none bg-white text-slate-900"
                }`}
              >
                <p className="whitespace-pre-wrap leading-snug">{m.text}</p>
              </div>
            </div>
          ))}
          {sending && (
            <div className="flex justify-start">
              <div className="rounded-xl rounded-tl-none bg-white px-3.5 py-2 text-xs text-slate-500 shadow-sm">
                Typing...
              </div>
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {/* Quick Replies */}
        <div className="flex gap-1.5 overflow-x-auto bg-white/80 px-3 py-2 border-t">
          {QUICK_REPLIES.map((qr) => (
            <button
              key={qr}
              onClick={() => void sendMessage(qr)}
              disabled={sending || !session}
              className="whitespace-nowrap rounded-full border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-50 disabled:opacity-50"
            >
              {qr}
            </button>
          ))}
        </div>

        {/* Input Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendMessage();
          }}
          className="flex items-center gap-2 bg-[#f0f2f5] px-3 py-2.5"
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Reply in English, Hindi, Hinglish, or Tamil..."
            aria-label="Message input"
            className="h-10 flex-1 rounded-full border border-slate-200 bg-white px-4 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            aria-label="Send message"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-[#075e54] text-white hover:bg-[#064e46] disabled:opacity-40"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
