import { cn } from "@/lib/utils";

const TONES: Record<string, { bg: string; text: string; dot: string }> = {
  RESOLVED: { bg: "bg-emerald-50", text: "text-emerald-800", dot: "bg-emerald-600" },
  SUCCEEDED: { bg: "bg-emerald-50", text: "text-emerald-800", dot: "bg-emerald-600" },
  REATTEMPT_SCHEDULED: { bg: "bg-emerald-50", text: "text-emerald-800", dot: "bg-emerald-600" },
  ADDRESS_UPDATED: { bg: "bg-emerald-50", text: "text-emerald-800", dot: "bg-emerald-600" },
  PREPAID_SWITCHED: { bg: "bg-emerald-50", text: "text-emerald-800", dot: "bg-emerald-600" },
  RTO_CONFIRMED: { bg: "bg-amber-50", text: "text-amber-900", dot: "bg-amber-600" },
  PENDING: { bg: "bg-amber-50", text: "text-amber-900", dot: "bg-amber-500" },
  WRITE_PENDING: { bg: "bg-amber-50", text: "text-amber-900", dot: "bg-amber-500" },
  AWAITING_CONFIRMATION: { bg: "bg-zinc-100", text: "text-zinc-800", dot: "bg-zinc-700" },
  WAITING_FOR_CUSTOMER: { bg: "bg-sky-50", text: "text-sky-800", dot: "bg-sky-600" },
  COLLECTING_DETAILS: { bg: "bg-sky-50", text: "text-sky-800", dot: "bg-sky-600" },
  VALIDATING_DETAILS: { bg: "bg-sky-50", text: "text-sky-800", dot: "bg-sky-600" },
  IN_FLIGHT: { bg: "bg-sky-50", text: "text-sky-800", dot: "bg-sky-600" },
  UNKNOWN: { bg: "bg-orange-50", text: "text-orange-900", dot: "bg-orange-600" },
  NEEDS_REVIEW: { bg: "bg-red-50", text: "text-red-800", dot: "bg-red-600" },
  FAILED: { bg: "bg-red-50", text: "text-red-800", dot: "bg-red-600" },
  HUMAN_HANDOFF: { bg: "bg-red-50", text: "text-red-800", dot: "bg-red-600" },
  OPTED_OUT: { bg: "bg-zinc-100", text: "text-zinc-700", dot: "bg-zinc-500" },
  CLOSED: { bg: "bg-zinc-100", text: "text-zinc-700", dot: "bg-zinc-500" },
};

const FALLBACK = { bg: "bg-zinc-100", text: "text-zinc-700", dot: "bg-zinc-400" };

export function StatusBadge({ status }: { status: string }) {
  const tone = TONES[status] ?? FALLBACK;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[11px] font-medium leading-4 whitespace-nowrap",
        tone.bg,
        tone.text,
      )}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", tone.dot)} />
      {status.replaceAll("_", " ")}
    </span>
  );
}
