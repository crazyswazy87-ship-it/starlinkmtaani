import { useState } from "react";
import { EMPTY_TX_FILTERS, useAdminPackages, useTransactions, type TxFilters } from "../../api/adminHooks.ts";
import { QueryState } from "../../components/ui/QueryState.tsx";
import { Table } from "../../components/ui/Table.tsx";
import { btnGhost, inputCls } from "../../components/ui/styles.ts";
import { formatTime, ksh } from "../../utils/format.ts";

const STATUSES = ["successful", "initiated", "pending", "failed", "cancelled", "expired", "reconciliation_required", "points_paid", "awaiting_payment"];

export function Transactions() {
  const [f, setF] = useState<TxFilters>(EMPTY_TX_FILTERS);
  const q = useTransactions(f); const pk = useAdminPackages();
  const set = (k: keyof TxFilters) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <>
      <h1 className="mb-6 text-3xl font-semibold tracking-tight">Transactions</h1>
      <form className="glass mb-4 grid grid-cols-2 gap-3 p-4 lg:grid-cols-6" aria-label="Filters" onSubmit={(e) => e.preventDefault()}>
        <label className="text-xs text-dim">From<input type="date" value={f.from} onChange={set("from")} className={`${inputCls} mt-1`} /></label>
        <label className="text-xs text-dim">To<input type="date" value={f.to} onChange={set("to")} className={`${inputCls} mt-1`} /></label>
        <label className="text-xs text-dim">Status<select value={f.status} onChange={set("status")} className={`${inputCls} mt-1`}><option value="">All</option>{STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}</select></label>
        <label className="text-xs text-dim">Package<select value={f.packageId} onChange={set("packageId")} className={`${inputCls} mt-1`}><option value="">All</option>{(pk.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className="text-xs text-dim">Method<select value={f.method} onChange={set("method")} className={`${inputCls} mt-1`}><option value="">All</option><option value="mpesa">M-Pesa</option><option value="points">Points</option><option value="split">Split</option></select></label>
        <label className="text-xs text-dim">Customer phone<input value={f.phone} onChange={set("phone")} placeholder="2547…" className={`${inputCls} mt-1`} /></label>
        <button type="button" className={`${btnGhost} col-span-2 lg:col-span-1`} onClick={() => setF(EMPTY_TX_FILTERS)}>Clear filters</button>
      </form>
      <QueryState query={q} isEmpty={(d) => d.length === 0} emptyMessage="No transactions match these filters.">
        {(rows) => <Table caption="Transactions" rows={rows} rowKey={(r) => r.purchaseId} columns={[
          { key: "d", header: "Date", render: (r) => formatTime(r.date) },
          { key: "p", header: "Phone", render: (r) => r.phone ?? "—" },
          { key: "k", header: "Package", render: (r) => r.packageName },
          { key: "a", header: "Amount", render: (r) => ksh(r.price) },
          { key: "m", header: "Method", render: (r) => r.method },
          { key: "mp", header: "M-Pesa paid", render: (r) => ksh(r.mpesaAmount) },
          { key: "pt", header: "Points used", render: (r) => r.pointsUsed },
          { key: "r", header: "Receipt", render: (r) => <span className="font-mono text-xs">{r.receipt ?? "—"}</span> },
          { key: "s", header: "Status", render: (r) => <span className={r.status === "successful" || r.status === "points_paid" ? "text-accent" : r.status === "failed" || r.status === "reconciliation_required" ? "text-[var(--danger)]" : "text-dim"}>{r.status.replace(/_/g, " ")}</span> },
        ]} />}
      </QueryState>
    </>
  );
}
