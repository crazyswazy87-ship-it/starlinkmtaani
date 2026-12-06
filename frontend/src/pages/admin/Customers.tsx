import { useState, type FormEvent } from "react";
import type { SessionItem } from "@starlink/shared";
import { useAdjustPoints, useAdminCustomer, useAdminCustomers, useBlockDevice, useBlockedDevices, useDisconnectSession, useExtendSession, useUnblockDevice } from "../../api/adminHooks.ts";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog.tsx";
import { Field } from "../../components/ui/Field.tsx";
import { Modal } from "../../components/ui/Modal.tsx";
import { QueryState } from "../../components/ui/QueryState.tsx";
import { Table } from "../../components/ui/Table.tsx";
import { useToast } from "../../components/ui/Toast.tsx";
import { btnGhost, btnPrimary, btnSmall, inputCls } from "../../components/ui/styles.ts";
import { formatDate, formatTime, ksh, toInt } from "../../utils/format.ts";

export function Customers() {
  const [search, setSearch] = useState(""); const [q, setQ] = useState("");
  const list = useAdminCustomers(q);
  const [openId, setOpenId] = useState<string | null>(null);
  const submit = (e: FormEvent) => { e.preventDefault(); setQ(search.trim()); };
  return (
    <>
      <h1 className="mb-6 text-3xl font-semibold tracking-tight">Customers</h1>
      <form onSubmit={submit} className="mb-4 flex gap-2" role="search"><input aria-label="Search by phone or name" placeholder="Search phone or name" value={search} onChange={(e) => setSearch(e.target.value)} className={`${inputCls} max-w-sm`} /><button className={btnPrimary}>Search</button></form>
      <QueryState query={list} isEmpty={(d) => d.length === 0} emptyMessage="No customers found.">
        {(rows) => <Table caption="Customers" rows={rows} rowKey={(r) => r.id} columns={[
          { key: "n", header: "Customer", render: (r) => <><div className="font-medium">{r.name ?? "—"}</div><div className="text-xs text-dim">{r.phone}</div></> },
          { key: "p", header: "Points", render: (r) => r.points },
          { key: "s", header: "Total spent", render: (r) => ksh(r.totalSpent) },
          { key: "a", header: "Active sessions", render: (r) => r.activeSessions },
          { key: "st", header: "Status", render: (r) => <span className={r.status === "blocked" ? "text-[var(--danger)]" : "text-dim"}>{r.status}</span> },
          { key: "d", header: "Joined", render: (r) => formatDate(r.createdAt) },
          { key: "v", header: "", align: "right", render: (r) => <button className={btnSmall} onClick={() => setOpenId(r.id)}>View</button> },
        ]} />}
      </QueryState>
      <CustomerDrawer id={openId} onClose={() => setOpenId(null)} />
    </>
  );
}

function CustomerDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useAdminCustomer(id); const toast = useToast();
  const adjust = useAdjustPoints(); const disc = useDisconnectSession(); const ext = useExtendSession(); const block = useBlockDevice(); const unblock = useUnblockDevice(); const blocked = useBlockedDevices();
  const [pts, setPts] = useState(""); const [reason, setReason] = useState(""); const [err, setErr] = useState<string | undefined>();
  const [target, setTarget] = useState<{ kind: "disconnect" | "block"; s: SessionItem } | null>(null);
  const [extend, setExtend] = useState<{ s: SessionItem; minutes: string } | null>(null);
  const blockedMacs = new Set((blocked.data ?? []).map((b) => b.mac));
  const fail = (e: Error) => toast.push(e.message, "error");

  const doAdjust = (e: FormEvent) => {
    e.preventDefault(); if (!id) return;
    const n = toInt(pts);
    if (n === null || Number.isNaN(n) || n === 0) return setErr("Enter a non-zero whole number (negative to deduct)");
    if (reason.trim().length < 5) return setErr("A reason of at least 5 characters is required");
    setErr(undefined);
    adjust.mutate({ id, points: n, reason: reason.trim() }, { onSuccess: (r) => { toast.push(`New balance: ${r.newBalance} points`, "success"); setPts(""); setReason(""); }, onError: fail });
  };

  return (
    <Modal open={id !== null} variant="drawer" title="Customer" onClose={onClose}>
      <QueryState query={q}>
        {(c) => (
          <div className="space-y-6 text-sm">
            <div><div className="text-lg font-semibold">{c.profile.name ?? c.profile.phone}</div><div className="text-dim">{c.profile.phone} · joined {formatDate(c.profile.createdAt)}</div></div>
            <dl className="grid grid-cols-2 gap-3">
              <div><dt className="text-dim">Points</dt><dd className="text-xl font-semibold text-accent">{c.points}</dd></div>
              <div><dt className="text-dim">Total spent</dt><dd className="text-xl font-semibold">{ksh(c.totalSpent)}</dd></div>
              <div><dt className="text-dim">Lifetime earned</dt><dd>{c.lifetimeEarned}</dd></div>
              <div><dt className="text-dim">Lifetime redeemed</dt><dd>{c.lifetimeRedeemed}</dd></div>
            </dl>

            <section><h3 className="mb-2 font-semibold">Sessions</h3>
              {c.sessions.length === 0 ? <p className="text-dim">No sessions.</p> : <ul className="space-y-2">{c.sessions.map((s) => (
                <li key={s.sessionId} className="rounded-2xl border border-white/10 p-3">
                  <div className="flex justify-between gap-2"><span className="font-medium">{s.packageName}</span><span className={s.status === "active" ? "text-accent" : "text-dim"}>{s.status}</span></div>
                  <div className="text-xs text-dim">{s.clientMac}{s.expiryTime ? ` · expires ${formatTime(s.expiryTime)}` : ""}</div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {s.status === "active" && <><button className={btnSmall} onClick={() => setTarget({ kind: "disconnect", s })}>Disconnect</button><button className={btnSmall} onClick={() => setExtend({ s, minutes: "30" })}>Extend</button></>}
                    {blockedMacs.has(s.clientMac) ? <button className={btnSmall} onClick={() => unblock.mutate(s.clientMac, { onSuccess: () => toast.push("Device unblocked", "success"), onError: fail })}>Unblock device</button> : <button className={btnSmall} onClick={() => setTarget({ kind: "block", s })}>Block device</button>}
                  </div>
                </li>))}</ul>}
            </section>

            <section><h3 className="mb-2 font-semibold">Adjust points</h3>
              <form onSubmit={doAdjust} noValidate>
                <div className="grid grid-cols-3 gap-x-3"><Field label="Points (+/−)">{(p) => <input {...p} inputMode="numeric" value={pts} onChange={(e) => setPts(e.target.value)} className={inputCls} />}</Field>
                  <div className="col-span-2"><Field label="Reason (required)" error={err}>{(p) => <input {...p} value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} />}</Field></div></div>
                <button className={btnPrimary} disabled={adjust.isPending}>Apply adjustment</button>
              </form>
            </section>

            <section><h3 className="mb-2 font-semibold">Purchases</h3>
              {c.purchases.length === 0 ? <p className="text-dim">None.</p> : <ul className="divide-y divide-white/10">{c.purchases.map((p) => <li key={p.purchaseId} className="flex justify-between gap-2 py-2"><span>{p.packageName}<span className="block text-xs text-dim">{formatTime(p.createdAt)} · {p.receipt ?? "no receipt"}</span></span><span className="text-right">{ksh(p.price)}<span className="block text-xs text-dim">{p.status}{p.pointsUsed > 0 ? ` · ${p.pointsUsed} pts` : ""}</span></span></li>)}</ul>}
            </section>
            <section><h3 className="mb-2 font-semibold">Points history</h3>
              {c.pointsHistory.length === 0 ? <p className="text-dim">None.</p> : <ul className="divide-y divide-white/10">{c.pointsHistory.map((h) => <li key={h.id} className="flex justify-between gap-2 py-2"><span>{h.description}<span className="block text-xs text-dim">{formatTime(h.createdAt)} · {h.type}</span></span><span className={h.points >= 0 ? "text-accent" : ""}>{h.points > 0 ? "+" : ""}{h.points}<span className="block text-xs text-dim">→ {h.newBalance}</span></span></li>)}</ul>}
            </section>
          </div>
        )}
      </QueryState>

      <ConfirmDialog open={target !== null} danger title={target?.kind === "block" ? "Block device" : "Disconnect session"} busy={disc.isPending || block.isPending}
        message={target?.kind === "block" ? `Block ${target.s.clientMac}? It will not be able to buy or use internet.` : `Disconnect ${target?.s.clientMac ?? ""} now? The remaining time is forfeited.`}
        confirmLabel={target?.kind === "block" ? "Block" : "Disconnect"} onCancel={() => setTarget(null)}
        onConfirm={() => { if (!target) return; const done = () => { toast.push("Done", "success"); setTarget(null); };
          if (target.kind === "disconnect") disc.mutate(target.s.sessionId, { onSuccess: done, onError: fail });
          else block.mutate({ mac: target.s.clientMac, reason: "Blocked by admin" }, { onSuccess: done, onError: fail }); }} />
      <Modal open={extend !== null} title="Extend session" onClose={() => setExtend(null)}
        footer={<><button className={btnGhost} onClick={() => setExtend(null)}>Cancel</button><button className={btnPrimary} disabled={ext.isPending} onClick={() => { if (!extend) return; const m = toInt(extend.minutes); if (m === null || Number.isNaN(m) || m < 1 || m > 10080) return toast.push("Enter 1 to 10080 minutes", "error"); ext.mutate({ id: extend.s.sessionId, minutes: m }, { onSuccess: () => { toast.push("Session extended", "success"); setExtend(null); }, onError: fail }); }}>Extend</button></>}>
        <Field label="Minutes to add">{(p) => <input {...p} inputMode="numeric" value={extend?.minutes ?? ""} onChange={(e) => setExtend((s) => (s ? { ...s, minutes: e.target.value } : s))} className={inputCls} />}</Field>
      </Modal>
    </Modal>
  );
}
