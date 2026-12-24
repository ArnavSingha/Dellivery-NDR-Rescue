"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BarChart3, Inbox, LayoutDashboard, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";

const NAV_ITEMS = [
  { href: "/ops", label: "Overview", icon: LayoutDashboard },
  { href: "/ops/inbox", label: "Shipment Inbox", icon: Inbox },
  { href: "/ops/analytics", label: "Rescue Analytics", icon: BarChart3 },
];

export default function OpsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <div className="flex min-h-screen flex-col md:flex-row">
        <aside className="w-full border-b bg-white px-4 py-4 md:w-60 md:border-b-0 md:border-r md:py-6">
          <div className="mb-6 flex items-center gap-2 px-2">
            <ShieldCheck className="h-6 w-6 text-blue-600" />
            <div>
              <p className="text-sm font-semibold leading-tight">
                Dellivery NDR Rescue
              </p>
              <p className="text-xs text-slate-500">Ops Desk Console</p>
            </div>
          </div>
          <nav className="flex gap-1 overflow-x-auto md:flex-col">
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
                    "flex items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                    active
                      ? "bg-blue-50 text-blue-700"
                      : "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </Link>
              );
            })}
          </nav>
          <div className="mt-6 hidden rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600 md:block">
            <p className="font-semibold text-slate-800">Data Protection</p>
            <p className="mt-1">
              Customer PII and TMS credentials are masked/encrypted server-side.
            </p>
          </div>
        </aside>
        <main className="flex-1 p-5 md:p-8">{children}</main>
      </div>
    </div>
  );
}
