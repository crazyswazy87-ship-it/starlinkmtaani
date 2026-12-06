import { memo } from "react";
import { Link, Navigate } from "react-router-dom";
import type { ReceiptItem } from "@starlink/shared";
import { isUnauthorized } from "../api/client.ts";
import { useReceipts } from "../api/accountHooks.ts";
import { useAuth } from "../context/AuthContext.tsx";
import { QueryState } from "../components/ui/QueryState.tsx";
import { useNow } from "../utils/useNow.ts";
import { formatDuration, formatTime, ksh, remaining } from "../utils/format.ts";

const PAY_LABEL: Record<string, string> = { paid: "Paid", failed: "Not completed", awaiting_payment: "Awaiting payment" };

function expiryLine(r: ReceiptItem, now: number): string | null {
  if (r.status !== "paid" || !r.expiryTime) return null;
  const left = new Date(r.expiryTime).getTime() - now;
  if (r.sessionStatus === "active" && left > 0) return `${remaining(r.expiryTime, now)} left · ends ${formatTime(r.expiryTime)}`;
  return `${r.sessionStatus === "disconnected" ? "Ended" : "Expired"} ${formatTime(r.expiryTime)}`;
}

const Receipt = memo(function Receipt({ r, now }: { r: ReceiptItem; now: number }) {
  const exp = expiryLine(r, now);
  return (
    <li className="glass p-4 text-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="font-medium">{r.packageName}</div>
          <div className="text-dim">{formatDuration(r.durationMinutes)}</div>
        </div>
        <div className="text-right">
          <div className="text-lg font-semibold">{ksh(r.price)}</div>
          <div className={r.status === "paid" ? "text-accent" : "text-dim"}>{PAY_LABEL[r.status] ?? r.status}</div>
        </div>
      </div>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 border-t border-white/10 pt-3 text-dim">
        <dt>Date</dt><dd className="text-right text-white">{formatTime(r.createdAt)}</dd>
        {r.mpesaAmount > 0 && (<><dt>M-PESA</dt><dd className="text-right text-white">{ksh(r.mpesaAmount)}</dd></>)}
        {r.pointsUsed > 0 && (<><dt>Star Points</dt><dd className="text-right text-white">{r.pointsUsed} pts</dd></>)}
        {r.receipt && (<><dt>Reference</dt><dd className="text-right font-mono text-white">{r.receipt}</dd></>)}
        {exp && (<><dt>Access</dt><dd className="text-right text-white">{exp}</dd></>)}
      </dl>
    </li>
  );
});

export function Receipts() {
  const { user, loading } = useAuth();
  const q = useReceipts(!!user);
  const now = useNow(30_000);
  if (loading) return <div className="glass h-40 animate-pulse" aria-busy />;
  if (!user || (q.isError && isUnauthorized(q.error))) return <Navigate to="/signin?next=/account/receipts" replace />;
  return (
    <QueryState query={q}>
      {(d) => (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h1 className="text-2xl font-semibold tracking-tight">Your receipts</h1>
            <Link to="/account" className="text-sm text-accent underline">Back to account</Link>
          </div>
          <section className="glass p-5" aria-label="Spending summary">
            <div className="text-xs uppercase tracking-widest text-dim">Total spent</div>
            <div className="mt-1 text-4xl font-semibold">{ksh(d.summary.totalSpentKsh)}</div>
            <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm text-dim">
              <span>{d.summary.packagesPurchased} {d.summary.packagesPurchased === 1 ? "package" : "packages"}</span>
              {d.summary.pointsSpent > 0 && <span>{d.summary.pointsSpent} pts redeemed</span>}
              {d.summary.mostRecent && <span>Latest: {d.summary.mostRecent.packageName}, {formatTime(d.summary.mostRecent.createdAt)}</span>}
            </div>
          </section>
          {d.items.length === 0 ? <div className="glass p-5 text-sm text-dim">No purchases yet. <Link to="/" className="text-accent underline">Pick a package</Link></div> : (
            <ul className="space-y-3">{d.items.map((r) => <Receipt key={r.purchaseId} r={r} now={now} />)}</ul>
          )}
        </div>
      )}
    </QueryState>
  );
}
