import { cn } from "@/lib/utils";

const STATUS_STYLES: Record<string, string> = {
  RESOLVED: "bg-emerald-50 text-emerald-700 border-emerald-200",
  SUCCEEDED: "bg-emerald-50 text-emerald-700 border-emerald-200",
  REATTEMPT_SCHEDULED: "bg-emerald-50 text-emerald-700 border-emerald-200",
  ADDRESS_UPDATED: "bg-emerald-50 text-emerald-700 border-emerald-200",
  PREPAID_SWITCHED: "bg-emerald-50 text-emerald-700 border-emerald-200",
  RTO_CONFIRMED: "bg-amber-50 text-amber-800 border-amber-200",
  WAITING_FOR_CUSTOMER: "bg-sky-50 text-sky-700 border-sky-200",
  COLLECTING_DETAILS: "bg-sky-50 text-sky-700 border-sky-200",
  VALIDATING_DETAILS: "bg-indigo-50 text-indigo-700 border-indigo-200",
  AWAITING_CONFIRMATION: "bg-violet-50 text-violet-700 border-violet-200",
  WRITE_PENDING: "bg-amber-50 text-amber-800 border-amber-200",
  PENDING: "bg-amber-50 text-amber-800 border-amber-200",
  IN_FLIGHT: "bg-sky-50 text-sky-700 border-sky-200",
  UNKNOWN: "bg-orange-50 text-orange-800 border-orange-200",
  NEEDS_REVIEW: "bg-rose-50 text-rose-700 border-rose-200",
  FAILED: "bg-rose-50 text-rose-700 border-rose-200",
  HUMAN_HANDOFF: "bg-rose-50 text-rose-700 border-rose-200",
  OPTED_OUT: "bg-slate-100 text-slate-700 border-slate-300",
  CLOSED: "bg-slate-100 text-slate-700 border-slate-300",
};

export function StatusBadge({ status }: { status: string }) {
  const cls =
    STATUS_STYLES[status] ?? "bg-slate-100 text-slate-700 border-slate-200";
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium",
        cls,
      )}
    >
      {status.replaceAll("_", " ")}
    </span>
  );
}
