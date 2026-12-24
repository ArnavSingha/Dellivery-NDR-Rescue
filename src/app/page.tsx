import Link from "next/link";

export default function HomePage() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <h1 className="text-3xl font-semibold tracking-tight">
        Dellivery NDR Rescue
      </h1>
      <p className="mt-3 text-slate-600">
        Multilingual COD delivery rescue platform with durable PostgreSQL
        outbox, idempotent TMS adapter, PII masking, customer chat, and
        operations console.
      </p>
      <div className="mt-6 flex flex-wrap gap-3">
        <Link
          href="/chat"
          className="rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700"
        >
          Try Customer Chat (/chat)
        </Link>
        <Link
          href="/ops"
          className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
        >
          Open Ops Desk Console
        </Link>
        <Link
          href="/ops/inbox"
          className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
        >
          View Shipment Inbox
        </Link>
      </div>
    </main>
  );
}
