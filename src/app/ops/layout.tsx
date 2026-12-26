"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowUpRight,
  BarChart3,
  Inbox,
  LayoutDashboard,
  Lock,
  MessageSquare,
} from "lucide-react";
import { cn } from "@/lib/utils";

const NAV_ITEMS = [
  { href: "/ops", label: "Overview", icon: LayoutDashboard },
  { href: "/ops/inbox", label: "Shipment Inbox", icon: Inbox },
  { href: "/ops/analytics", label: "Analytics", icon: BarChart3 },
];

export default function OpsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-950">
      <div className="flex min-h-screen flex-col md:flex-row">
        <aside className="flex w-full shrink-0 flex-col border-b border-zinc-200 bg-white md:sticky md:top-0 md:h-screen md:w-56 md:border-b-0 md:border-r">
          <div className="flex h-14 items-center justify-between border-b border-zinc-100 px-4 md:px-5">
            <Link href="/" className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-md bg-zinc-950 text-[11px] font-semibold text-white">
                D
              </span>
              <span className="text-[13px] font-semibold tracking-tight text-zinc-950">
                Dellivery
              </span>
            </Link>
            <span className="rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-zinc-500">
              Ops
            </span>
          </div>

          <nav className="flex gap-1 overflow-x-auto px-3 py-2.5 md:flex-1 md:flex-col md:px-3 md:py-4">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active =
                item.href === "/ops"
                  ? pathname === "/ops"
                  : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "relative flex items-center gap-2.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-[13px] font-medium transition-colors",
                    active
                      ? "bg-zinc-100 text-zinc-950"
                      : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-950",
                  )}
                >
                  {active && (
                    <span className="absolute left-0 top-1.5 hidden h-4 w-0.5 rounded-r bg-zinc-950 md:block" />
                  )}
                  <Icon
                    className={cn(
                      "h-3.5 w-3.5 shrink-0",
                      active ? "text-zinc-950" : "text-zinc-400",
                    )}
                  />
                  {item.label}
                </Link>
              );
            })}

            <div className="my-2 hidden border-t border-zinc-100 md:block" />

            <Link
              href="/chat"
              className="flex items-center justify-between gap-2 whitespace-nowrap rounded-md px-2.5 py-1.5 text-[13px] font-medium text-zinc-600 transition-colors hover:bg-zinc-50 hover:text-zinc-950"
            >
              <span className="flex items-center gap-2.5">
                <MessageSquare className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                Customer Chat
              </span>
              <ArrowUpRight className="hidden h-3 w-3 text-zinc-400 md:block" />
            </Link>
          </nav>

          <div className="hidden border-t border-zinc-100 p-4 md:block">
            <div className="flex items-start gap-2 text-[11px] leading-relaxed text-zinc-500">
              <Lock className="mt-0.5 h-3 w-3 shrink-0 text-zinc-400" />
              <p>
                PII is masked before rendering. TMS keys stay encrypted server-side.
              </p>
            </div>
          </div>
        </aside>

        <main className="min-w-0 flex-1">
          <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 md:px-8 md:py-8">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
