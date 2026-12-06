import { useEffect, useState, type FormEvent } from "react";
import type { Promotion, PromotionInput, RewardAdminSettings } from "@starlink/shared";
import { useAdminRewards, useAwardBonus, useSavePromotion, useSaveRewardSettings } from "../../api/adminHooks.ts";
import { Field } from "../../components/ui/Field.tsx";
import { Modal } from "../../components/ui/Modal.tsx";
import { QueryState } from "../../components/ui/QueryState.tsx";
import { StatTile } from "../../components/ui/StatTile.tsx";
import { Table } from "../../components/ui/Table.tsx";
import { useToast } from "../../components/ui/Toast.tsx";
import { LineChart } from "../../components/admin/Charts.tsx";
import { btnGhost, btnPrimary, btnSmall, inputCls } from "../../components/ui/styles.ts";
import { formatDate, fromLocalInput, ksh, toInt, toLocalInput } from "../../utils/format.ts";

export function AdminRewards() {
  const q = useAdminRewards();
  return (
    <>
      <h1 className="mb-6 text-3xl font-semibold tracking-tight">Rewards</h1>
      <QueryState query={q}>
        {(r) => (
          <div className="space-y-6">
            <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Star Points totals">
              <StatTile label="In circulation" value={r.inCirculation} tone="accent" />
              <StatTile label="Outstanding liability" value={ksh(r.outstandingValueKsh)} />
              <StatTile label="Total earned" value={r.totalEarned} />
              <StatTile label="Total redeemed" value={r.totalRedeemed} />
            </section>
            <LineChart data={r.byDay} title="Points per day" />
            <div className="grid gap-6 lg:grid-cols-2"><SettingsForm initial={r.settings} /><BonusForm /></div>
            <section><h2 className="mb-2 font-semibold">Top customers</h2>
              <Table caption="Customer reward ranking" rows={r.ranking} rowKey={(x) => x.customerId} empty="No points yet." columns={[{ key: "p", header: "Customer", render: (x) => x.phone }, { key: "a", header: "Balance", render: (x) => x.points }, { key: "l", header: "Lifetime earned", render: (x) => x.lifetimeEarned }]} /></section>
            <Promotions rows={r.promotions} enabled={r.settings.promotionsEnabled} />
          </div>
        )}
      </QueryState>
    </>
  );
}

function SettingsForm({ initial }: { initial: RewardAdminSettings }) {
  const save = useSaveRewardSettings(); const toast = useToast();
  const [f, setF] = useState({ earn: String(initial.earnUnitKsh), redeem: String(initial.redeemValueKsh), min: String(initial.minRedemptionPoints), exp: String(initial.expiryDays), promo: initial.promotionsEnabled });
  useEffect(() => setF({ earn: String(initial.earnUnitKsh), redeem: String(initial.redeemValueKsh), min: String(initial.minRedemptionPoints), exp: String(initial.expiryDays), promo: initial.promotionsEnabled }), [initial]);
  const [err, setErr] = useState<string | undefined>();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const earn = toInt(f.earn), redeem = toInt(f.redeem), min = toInt(f.min), exp = toInt(f.exp);
    if ([earn, redeem, min].some((v) => v === null || Number.isNaN(v) || (v as number) < 1) || exp === null || Number.isNaN(exp) || exp < 0) return setErr("Rates and minimum must be whole numbers ≥ 1; expiry ≥ 0 (0 = never)");
    setErr(undefined);
    save.mutate({ earnUnitKsh: earn as number, redeemValueKsh: redeem as number, minRedemptionPoints: min as number, expiryDays: exp, promotionsEnabled: f.promo }, { onSuccess: () => toast.push("Rewards settings saved", "success"), onError: (x) => toast.push(x.message, "error") });
  };
  return (
    <form onSubmit={submit} className="glass p-5" noValidate aria-label="Rewards settings">
      <h2 className="mb-3 font-semibold">Earning & redemption</h2>
      <Field label="KSh spent per 1 point earned">{(p) => <input {...p} inputMode="numeric" value={f.earn} onChange={(e) => setF({ ...f, earn: e.target.value })} className={inputCls} />}</Field>
      <Field label="KSh credit per 1 point redeemed">{(p) => <input {...p} inputMode="numeric" value={f.redeem} onChange={(e) => setF({ ...f, redeem: e.target.value })} className={inputCls} />}</Field>
      <Field label="Minimum points to redeem">{(p) => <input {...p} inputMode="numeric" value={f.min} onChange={(e) => setF({ ...f, min: e.target.value })} className={inputCls} />}</Field>
      <Field label="Points expire after (days)" hint="0 = never" error={err}>{(p) => <input {...p} inputMode="numeric" value={f.exp} onChange={(e) => setF({ ...f, exp: e.target.value })} className={inputCls} />}</Field>
      <label className="mb-4 flex items-center gap-2 text-sm"><input type="checkbox" checked={f.promo} onChange={(e) => setF({ ...f, promo: e.target.checked })} />Promotional bonuses enabled</label>
      <button className={btnPrimary} disabled={save.isPending}>Save settings</button>
    </form>
  );
}

function BonusForm() {
  const award = useAwardBonus(); const toast = useToast();
  const [id, setId] = useState(""); const [pts, setPts] = useState(""); const [reason, setReason] = useState(""); const [err, setErr] = useState<string | undefined>();
  const submit = (e: FormEvent) => {
    e.preventDefault(); const n = toInt(pts);
    if (!id.trim()) return setErr("Customer ID required (copy it from the Customers page)");
    if (n === null || Number.isNaN(n) || n < 1) return setErr("Points must be a whole number ≥ 1");
    if (reason.trim().length < 5) return setErr("Reason of at least 5 characters required");
    setErr(undefined);
    award.mutate({ customerId: id.trim(), points: n, reason: reason.trim() }, { onSuccess: (r) => { toast.push(`Bonus awarded. New balance ${r.newBalance}`, "success"); setPts(""); setReason(""); }, onError: (x) => toast.push(x.message, "error") });
  };
  return (
    <form onSubmit={submit} className="glass p-5" noValidate aria-label="Award bonus points">
      <h2 className="mb-3 font-semibold">Award bonus points</h2>
      <Field label="Customer ID">{(p) => <input {...p} value={id} onChange={(e) => setId(e.target.value)} className={inputCls} />}</Field>
      <Field label="Points">{(p) => <input {...p} inputMode="numeric" value={pts} onChange={(e) => setPts(e.target.value)} className={inputCls} />}</Field>
      <Field label="Reason" error={err}>{(p) => <input {...p} value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} />}</Field>
      <button className={btnPrimary} disabled={award.isPending}>Award points</button>
    </form>
  );
}

const blankPromo: PromotionInput = { name: "", kind: "bonus_points", bonusPoints: 5, multiplierPercent: 200, isActive: true, startsAt: null, endsAt: null };
function Promotions({ rows, enabled }: { rows: Promotion[]; enabled: boolean }) {
  const save = useSavePromotion(); const toast = useToast();
  const [edit, setEdit] = useState<{ id?: string | undefined; p: PromotionInput } | null>(null);
  const [err, setErr] = useState<string | undefined>();
  const submit = (e: FormEvent) => {
    e.preventDefault(); if (!edit) return;
    if (!edit.p.name.trim()) return setErr("Name required");
    if (edit.p.kind === "bonus_points" && (!Number.isInteger(edit.p.bonusPoints) || edit.p.bonusPoints < 1)) return setErr("Bonus points must be a whole number ≥ 1");
    if (edit.p.kind === "multiplier" && (!Number.isInteger(edit.p.multiplierPercent) || edit.p.multiplierPercent < 101 || edit.p.multiplierPercent > 1000)) return setErr("Multiplier must be 101–1000 (%), e.g. 200 = double points");
    setErr(undefined);
    save.mutate({ id: edit.id, input: edit.p }, { onSuccess: () => { toast.push("Promotion saved", "success"); setEdit(null); }, onError: (x) => toast.push(x.message, "error") });
  };
  const upd = (patch: Partial<PromotionInput>) => setEdit((s) => (s ? { ...s, p: { ...s.p, ...patch } } : s));
  return (
    <section>
      <div className="mb-2 flex items-center justify-between"><h2 className="font-semibold">Promotional campaigns</h2><button className={btnPrimary} onClick={() => { setErr(undefined); setEdit({ p: blankPromo }); }}>New promotion</button></div>
      {!enabled && <p className="mb-2 text-sm text-dim">Promotions are currently disabled in the settings above, so none will apply.</p>}
      <Table caption="Promotions" rows={rows} rowKey={(r) => r.id} empty="No promotions yet." columns={[
        { key: "n", header: "Name", render: (r) => r.name },
        { key: "k", header: "Reward", render: (r) => r.kind === "bonus_points" ? `+${r.bonusPoints} points per purchase` : `${r.multiplierPercent}% of normal points` },
        { key: "w", header: "Window", render: (r) => <span className="text-xs text-dim">{r.startsAt ? formatDate(r.startsAt) : "now"} → {r.endsAt ? formatDate(r.endsAt) : "no end"}</span> },
        { key: "a", header: "Status", render: (r) => <span className={r.isActive ? "text-accent" : "text-dim"}>{r.isActive ? "Active" : "Off"}</span> },
        { key: "e", header: "", align: "right", render: (r) => <button className={btnSmall} onClick={() => { setErr(undefined); setEdit({ id: r.id, p: { name: r.name, kind: r.kind, bonusPoints: r.bonusPoints, multiplierPercent: r.multiplierPercent, isActive: r.isActive, startsAt: r.startsAt, endsAt: r.endsAt } }); }}>Edit</button> },
      ]} />
      <Modal open={edit !== null} title={edit?.id ? "Edit promotion" : "New promotion"} onClose={() => setEdit(null)}
        footer={<><button className={btnGhost} onClick={() => setEdit(null)}>Cancel</button><button type="submit" form="promo-form" className={btnPrimary} disabled={save.isPending}>Save</button></>}>
        {edit && (
          <form id="promo-form" onSubmit={submit} noValidate>
            <Field label="Name" error={err}>{(p) => <input {...p} value={edit.p.name} onChange={(e) => upd({ name: e.target.value })} className={inputCls} />}</Field>
            <Field label="Type">{(p) => <select {...p} value={edit.p.kind} onChange={(e) => upd({ kind: e.target.value as PromotionInput["kind"] })} className={inputCls}><option value="bonus_points">Bonus points per purchase</option><option value="multiplier">Points multiplier</option></select>}</Field>
            {edit.p.kind === "bonus_points"
              ? <Field label="Bonus points">{(p) => <input {...p} inputMode="numeric" value={edit.p.bonusPoints} onChange={(e) => upd({ bonusPoints: Number(e.target.value) })} className={inputCls} />}</Field>
              : <Field label="Multiplier (%)" hint="200 = double points">{(p) => <input {...p} inputMode="numeric" value={edit.p.multiplierPercent} onChange={(e) => upd({ multiplierPercent: Number(e.target.value) })} className={inputCls} />}</Field>}
            <div className="grid grid-cols-2 gap-x-4">
              <Field label="Starts">{(p) => <input {...p} type="datetime-local" value={toLocalInput(edit.p.startsAt)} onChange={(e) => upd({ startsAt: fromLocalInput(e.target.value) })} className={inputCls} />}</Field>
              <Field label="Ends">{(p) => <input {...p} type="datetime-local" value={toLocalInput(edit.p.endsAt)} onChange={(e) => upd({ endsAt: fromLocalInput(e.target.value) })} className={inputCls} />}</Field>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edit.p.isActive} onChange={(e) => upd({ isActive: e.target.checked })} />Active</label>
          </form>
        )}
      </Modal>
    </section>
  );
}
