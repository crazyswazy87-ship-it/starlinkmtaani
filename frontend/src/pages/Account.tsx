import { useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import type { SessionItem } from "@starlink/shared";
import { isUnauthorized } from "../api/client.ts";
import { useAccount, useLogout, useReconnect, useUpdateName } from "../api/accountHooks.ts";
import { useAuth } from "../context/AuthContext.tsx";
import { usePortal } from "../context/PortalContext.tsx";
import { QueryState } from "../components/ui/QueryState.tsx";
import { useToast } from "../components/ui/Toast.tsx";
import { btnGhost, btnPrimary, btnSmall, inputCls } from "../components/ui/styles.ts";
import { formatTime, ksh, remaining } from "../utils/format.ts";

const statusLabel: Record<string, string> = { active: "Active", expired: "Expired", expiring: "Ending", activating: "Activating", failed: "Needs help", payment_confirmed: "Activating", disconnected: "Disconnected", pending_payment: "Pending", reconnection_pending: "Reconnecting" };

export function Account() {
  const { user, loading } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const { contextId } = usePortal();
  const q = useAccount(!!user);
  const logout = useLogout();
  const reconnect = useReconnect();
  const rename = useUpdateName();
  const [name, setName] = useState("");
  const [editing, setEditing] = useState(false);

  if (loading) return <div className="glass h-40 animate-pulse" aria-busy />;
  if (!user || (q.isError && isUnauthorized(q.error))) return <Navigate to="/signin?next=/account" replace />;

  const doReconnect = async (s: SessionItem) => {
    if (!contextId) { toast.push("Open this page from the Wi-Fi sign-in prompt on this device first.", "error"); return; }
    try {
      const r = await reconnect.mutateAsync({ contextId });
      if (r.reconnected && r.purchaseId) { toast.push("Reconnecting this device…", "success"); nav(`/connect/${r.purchaseId}`); }
      else toast.push(r.reason === "ACTIVATING" ? "Your connection is still activating." : "No active package to reconnect.", "info");
    } catch (e) { toast.push(e instanceof Error ? e.message : "Couldn't reconnect.", "error"); }
    void s;
  };

  return (
    <QueryState query={q}>
      {(a) => (
        <div className="space-y-5">
          <section className="glass p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h1 className="text-2xl font-semibold tracking-tight">{a.profile.name ?? "Your account"}</h1>
                <p className="text-sm text-dim">{a.profile.phone}</p>
              </div>
              <button className={btnGhost} onClick={() => logout.mutate(undefined, { onSuccess: () => nav("/") })}>Sign out</button>
            </div>
            {editing ? (
              <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); rename.mutate(name.trim(), { onSuccess: () => setEditing(false) }); }}>
                <label className="sr-only" htmlFor="nm">Name</label>
                <input id="nm" className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Your name" />
                <button className={btnPrimary} disabled={!name.trim() || rename.isPending}>Save</button>
              </form>
            ) : <button className="mt-3 text-sm text-accent underline" onClick={() => { setName(a.profile.name ?? ""); setEditing(true); }}>{a.profile.name ? "Change name" : "Add your name"}</button>}
          </section>

          <section className="glass p-6" aria-labelledby="pts">
            <h2 id="pts" className="text-xs uppercase tracking-widest text-dim">Star Points</h2>
            {a.rewards ? (
              <>
                <div className="mt-1 text-4xl font-semibold">{a.rewards.available}</div>
                <div className="text-accent">{ksh(a.rewards.creditValueKsh)} internet credit</div>
                <Link to="/rewards" className="mt-3 inline-block text-sm text-accent underline">View history &amp; redeem</Link>
              </>
            ) : <p className="mt-1 text-sm text-dim">Buy a package to start earning. KSh 10 spent = 1 point.</p>}
          </section>

          <section aria-labelledby="ses">
            <h2 id="ses" className="mb-2 font-semibold">Your sessions</h2>
            {a.sessions.length === 0 ? <div className="glass p-5 text-sm text-dim">No sessions yet.</div> : (
              <ul className="space-y-3">{a.sessions.map((s) => (
                <li key={s.sessionId} className="glass flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
                  <div>
                    <div className="font-medium">{s.packageName} <span className="ml-1 rounded-full bg-white/10 px-2 py-0.5 text-xs">{statusLabel[s.status] ?? s.status}</span></div>
                    {s.expiryTime && <div className="text-dim">{s.status === "active" ? `${remaining(s.expiryTime, Date.now())} left · ` : ""}ends {formatTime(s.expiryTime)}</div>}
                  </div>
                  {s.status === "active" && <button className={btnSmall} disabled={reconnect.isPending} onClick={() => void doReconnect(s)}>Reconnect this device</button>}
                </li>
              ))}</ul>
            )}
          </section>

          <section aria-labelledby="hist">
            <div className="mb-2 flex items-center justify-between"><h2 id="hist" className="font-semibold">Purchase history</h2><Link to="/account/receipts" className="text-sm text-accent underline">View receipts</Link></div>
            {a.purchases.length === 0 ? <div className="glass p-5 text-sm text-dim">No purchases yet.</div> : (
              <ul className="space-y-3">{a.purchases.map((p) => (
                <li key={p.purchaseId} className="glass p-4 text-sm">
                  <div className="flex justify-between"><span className="font-medium">{p.packageName}</span><span>{ksh(p.price)}</span></div>
                  <div className="mt-1 text-dim">{formatTime(p.createdAt)} · {p.status === "paid" ? "Paid" : p.status === "failed" ? "Not completed" : "Awaiting payment"}
                    {p.pointsUsed > 0 && ` · ${p.pointsUsed} pts`}{p.mpesaAmount > 0 && ` · M-PESA ${ksh(p.mpesaAmount)}`}{p.receipt && ` · ${p.receipt}`}</div>
                </li>
              ))}</ul>
            )}
          </section>
        </div>
      )}
    </QueryState>
  );
}
