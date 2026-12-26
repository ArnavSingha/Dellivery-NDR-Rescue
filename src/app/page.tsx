import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  MessageSquare,
  Shield,
  Workflow,
} from "lucide-react";

const TARGETS = [
  { label: "Outreach SLA", value: "< 30m", sub: "from failed attempt" },
  { label: "Pilot RTO target", value: "31% → <24%", sub: "4-week benchmark" },
  { label: "Re-attempt success", value: "> 70%", sub: "scheduled deliveries" },
  { label: "Cost ceiling", value: "≤ ₹10", sub: "per rescued shipment" },
];

const PIPELINE_STEPS = [
  {
    code: "01",
    title: "NDR ingested",
    detail: "Paginated GET /v1/ndr poll · 30 rpm shared limiter",
    status: "Synced",
    dot: "bg-zinc-400",
  },
  {
    code: "02",
    title: "Multilingual reply",
    detail: "EN / HI / Hinglish / Tamil · PII masked before LLM",
    status: "Detected",
    dot: "bg-zinc-400",
  },
  {
    code: "03",
    title: "Explicit confirmation",
    detail: "Date, slot & 6-digit pincode validated deterministically",
    status: "Confirmed",
    dot: "bg-amber-500",
  },
  {
    code: "04",
    title: "Idempotent TMS write",
    detail: "Persistent Idempotency-Key · reconciled on timeout",
    status: "Verified",
    dot: "bg-emerald-500",
  },
];

export default function HomePage() {
  return (
    <div className="min-h-screen bg-[#fafafa] text-zinc-950">
      {/* Top navigation */}
      <header className="sticky top-0 z-20 border-b border-zinc-200/80 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-6 w-6 items-center justify-center rounded-md bg-zinc-950 text-[11px] font-semibold text-white">
              D
            </div>
            <span className="text-[13px] font-semibold tracking-tight text-zinc-950">
              Dellivery NDR Rescue
            </span>
          </div>
          <nav className="flex items-center gap-5 text-[13px] font-medium text-zinc-600">
            <Link href="/chat" className="transition-colors hover:text-zinc-950">
              Customer Chat
            </Link>
            <Link
              href="/ops/inbox"
              className="hidden transition-colors hover:text-zinc-950 sm:inline"
            >
              Inbox
            </Link>
            <Link
              href="/ops"
              className="inline-flex h-8 items-center rounded-md bg-zinc-950 px-3 text-[12px] font-medium text-white transition-colors hover:bg-zinc-800"
            >
              Ops Console
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 pb-20 pt-16 sm:pt-20">
        {/* Split editorial hero */}
        <div className="grid items-start gap-12 lg:grid-cols-12 lg:gap-10">
          <div className="lg:col-span-7">
            <p className="font-mono text-[11px] font-medium uppercase tracking-wider text-zinc-500">
              Last-mile COD recovery
            </p>
            <h1 className="mt-4 text-4xl font-semibold leading-[1.08] tracking-[-0.035em] text-zinc-950 sm:text-5xl">
              Resolve failed deliveries before they turn into RTO.
            </h1>
            <p className="mt-5 max-w-xl text-[15px] leading-relaxed text-zinc-600">
              Contacts customers in English, Hindi, Hinglish, and Tamil.
              Validates dates, slots, and serviceable pincodes deterministically.
              Writes verified, idempotent outcomes to the TMS—and hands off
              cleanly to ops whenever a human should step in.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-2.5">
              <Link
                href="/chat"
                className="inline-flex h-10 items-center gap-2 rounded-md bg-zinc-950 px-4 text-[13px] font-medium text-white transition-colors hover:bg-zinc-800"
              >
                Try Customer Chat
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              <Link
                href="/ops"
                className="inline-flex h-10 items-center rounded-md border border-zinc-300 bg-white px-4 text-[13px] font-medium text-zinc-900 transition-colors hover:bg-zinc-50"
              >
                Open Ops Desk Console
              </Link>
              <Link
                href="/ops/inbox"
                className="inline-flex h-10 items-center gap-1 px-3 text-[13px] font-medium text-zinc-600 transition-colors hover:text-zinc-950"
              >
                View Shipment Inbox
                <ArrowUpRight className="h-3.5 w-3.5 text-zinc-400" />
              </Link>
            </div>
          </div>

          {/* Architectural execution preview card */}
          <div className="lg:col-span-5">
            <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
              <div className="flex items-center justify-between border-b border-zinc-100 bg-zinc-50/70 px-4 py-2.5">
                <span className="font-mono text-[11px] font-medium text-zinc-700">
                  Rescue pipeline
                </span>
                <span className="rounded border border-zinc-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-600">
                  5 NDR reasons
                </span>
              </div>
              <ol className="divide-y divide-zinc-100">
                {PIPELINE_STEPS.map((step) => (
                  <li
                    key={step.code}
                    className="flex items-start justify-between gap-3 px-4 py-3.5"
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <span className="mt-0.5 font-mono text-[11px] font-medium text-zinc-400 tabular-nums">
                        {step.code}
                      </span>
                      <div className="min-w-0">
                        <p className="text-[13px] font-medium text-zinc-950">
                          {step.title}
                        </p>
                        <p className="mt-0.5 text-[12px] leading-snug text-zinc-500">
                          {step.detail}
                        </p>
                      </div>
                    </div>
                    <span className="mt-0.5 inline-flex shrink-0 items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-2 py-0.5 text-[11px] font-medium text-zinc-700">
                      <span className={`h-1.5 w-1.5 rounded-full ${step.dot}`} />
                      {step.status}
                    </span>
                  </li>
                ))}
              </ol>
              <div className="flex items-center justify-between border-t border-zinc-100 bg-zinc-50/70 px-4 py-2.5 text-[11px] text-zinc-500">
                <span className="inline-flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  Zero duplicate writes on retry
                </span>
                <span className="font-mono text-[10px] text-zinc-400">
                  Idempotency-Key
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Pilot benchmark strip */}
        <div className="mt-16 grid grid-cols-2 divide-zinc-200 border-y border-zinc-200 bg-white md:grid-cols-4 md:divide-x">
          {TARGETS.map((t) => (
            <div key={t.label} className="px-5 py-6">
              <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                {t.label}
              </p>
              <p className="mt-2 font-mono text-xl font-semibold tracking-tight text-zinc-950 tabular-nums">
                {t.value}
              </p>
              <p className="mt-1 text-[12px] text-zinc-500">{t.sub}</p>
            </div>
          ))}
        </div>

        {/* Engineering guarantees */}
        <div className="mt-14 grid gap-6 md:grid-cols-3">
          <div className="rounded-lg border border-zinc-200 bg-white p-5">
            <MessageSquare className="h-4 w-4 text-zinc-900" />
            <h2 className="mt-3 text-[13px] font-semibold text-zinc-950">
              Multilingual &amp; confirmation-gated
            </h2>
            <p className="mt-1.5 text-[13px] leading-relaxed text-zinc-600">
              Detects EN, HI, Hinglish, and Tamil per turn without inferring
              from city. Every write requires explicit customer confirmation.
            </p>
          </div>
          <div className="rounded-lg border border-zinc-200 bg-white p-5">
            <Workflow className="h-4 w-4 text-zinc-900" />
            <h2 className="mt-3 text-[13px] font-semibold text-zinc-950">
              Idempotent TMS outbox
            </h2>
            <p className="mt-1.5 text-[13px] leading-relaxed text-zinc-600">
              Shared PostgreSQL 30 rpm limiter, persistent Idempotency-Key per
              write, and timeout reconciliation. No duplicate re-attempts.
            </p>
          </div>
          <div className="rounded-lg border border-zinc-200 bg-white p-5">
            <Shield className="h-4 w-4 text-zinc-900" />
            <h2 className="mt-3 text-[13px] font-semibold text-zinc-950">
              Privacy &amp; opt-out enforced
            </h2>
            <p className="mt-1.5 text-[13px] leading-relaxed text-zinc-600">
              AES-256-GCM encrypted credentials, fail-closed PII masking before
              LLM calls, STOP vs. abuse separation, and hard human takeover lock.
            </p>
          </div>
        </div>
      </main>

      <footer className="border-t border-zinc-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-2 px-6 py-5 text-[12px] text-zinc-500 sm:flex-row sm:items-center">
          <span>Pilot Workspace · Last-mile COD recovery</span>
          <div className="flex items-center gap-4">
            <Link href="/chat" className="hover:text-zinc-900">
              Chat Demo
            </Link>
            <Link href="/ops" className="hover:text-zinc-900">
              Ops Desk
            </Link>
            <Link href="/ops/analytics" className="hover:text-zinc-900">
              Analytics
            </Link>
            <Link href="/api/health" className="font-mono hover:text-zinc-900">
              /api/health
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
