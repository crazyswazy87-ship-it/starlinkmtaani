import { useState, type FormEvent } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import type { AdminPackageInput, InternetPackage } from "@starlink/shared";
import { useAdminPackages, useDeletePackage, useSavePackage } from "../../api/adminHooks.ts";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog.tsx";
import { Field } from "../../components/ui/Field.tsx";
import { Modal } from "../../components/ui/Modal.tsx";
import { QueryState } from "../../components/ui/QueryState.tsx";
import { Table } from "../../components/ui/Table.tsx";
import { useToast } from "../../components/ui/Toast.tsx";
import { btnGhost, btnPrimary, btnSmall, inputCls } from "../../components/ui/styles.ts";
import { formatDuration, fromLocalInput, ksh, toInt, toLocalInput } from "../../utils/format.ts";

interface Form { name: string; description: string; price: string; durationMinutes: string; dataLimitMB: string; downloadSpeedMbps: string; uploadSpeedMbps: string; category: string; isActive: boolean; isFeatured: boolean; displayOrder: string; promoPriceKsh: string; promoEndsAt: string }
const blank: Form = { name: "", description: "", price: "", durationMinutes: "", dataLimitMB: "", downloadSpeedMbps: "", uploadSpeedMbps: "", category: "standard", isActive: true, isFeatured: false, displayOrder: "0", promoPriceKsh: "", promoEndsAt: "" };
const fromPkg = (p: InternetPackage): Form => ({ name: p.name, description: p.description, price: String(p.price), durationMinutes: String(p.durationMinutes), dataLimitMB: p.dataLimitMB?.toString() ?? "", downloadSpeedMbps: p.downloadSpeedMbps?.toString() ?? "", uploadSpeedMbps: p.uploadSpeedMbps?.toString() ?? "", category: p.category, isActive: p.isActive, isFeatured: p.isFeatured, displayOrder: String(p.displayOrder), promoPriceKsh: p.promoPriceKsh?.toString() ?? "", promoEndsAt: toLocalInput(p.promoEndsAt) });

function validate(f: Form): { errors: Partial<Record<keyof Form, string>>; input: AdminPackageInput | null } {
  const e: Partial<Record<keyof Form, string>> = {};
  const price = toInt(f.price), dur = toInt(f.durationMinutes), data = toInt(f.dataLimitMB), dl = toInt(f.downloadSpeedMbps), ul = toInt(f.uploadSpeedMbps), order = toInt(f.displayOrder), promo = toInt(f.promoPriceKsh);
  if (!f.name.trim()) e.name = "Required";
  if (price === null || Number.isNaN(price) || price < 1) e.price = "Whole shillings, at least 1";
  if (dur === null || Number.isNaN(dur) || dur < 1) e.durationMinutes = "Whole minutes, at least 1";
  for (const [k, v] of [["dataLimitMB", data], ["downloadSpeedMbps", dl], ["uploadSpeedMbps", ul]] as const) if (v !== null && (Number.isNaN(v) || v < 1)) e[k] = "Leave empty for unlimited, or a positive whole number";
  if (order === null || Number.isNaN(order)) e.displayOrder = "Whole number";
  if (promo !== null && (Number.isNaN(promo) || promo < 0 || (price !== null && !Number.isNaN(price) && promo >= price))) e.promoPriceKsh = "Must be lower than the price";
  if (Object.keys(e).length > 0) return { errors: e, input: null };
  return { errors: e, input: { name: f.name.trim(), description: f.description.trim(), price: price as number, durationMinutes: dur as number, dataLimitMB: data, downloadSpeedMbps: dl, uploadSpeedMbps: ul, category: f.category.trim() || "standard", isActive: f.isActive, isFeatured: f.isFeatured, displayOrder: order as number, promoPriceKsh: promo, promoEndsAt: promo === null ? null : fromLocalInput(f.promoEndsAt) } };
}

export function Packages() {
  const q = useAdminPackages(); const save = useSavePackage(); const del = useDeletePackage(); const toast = useToast();
  const [editing, setEditing] = useState<{ id?: string | undefined; form: Form } | null>(null);
  const [errors, setErrors] = useState<Partial<Record<keyof Form, string>>>({});
  const [confirm, setConfirm] = useState<InternetPackage | null>(null);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setEditing((s) => (s ? { ...s, form: { ...s.form, [k]: v } } : s));
  const submit = (ev: FormEvent) => {
    ev.preventDefault(); if (!editing) return;
    const { errors: er, input } = validate(editing.form); setErrors(er); if (!input) return;
    save.mutate({ id: editing.id, input }, { onSuccess: () => { toast.push("Package saved", "success"); setEditing(null); }, onError: (e) => toast.push(e.message, "error") });
  };
  const txt = (k: keyof Form, label: string, hint?: string, type = "text") => (
    <Field label={label} error={errors[k]} hint={hint}>{(p) => <input {...p} type={type} value={editing?.form[k] as string} onChange={(e) => set(k, e.target.value as never)} className={inputCls} />}</Field>
  );

  return (
    <>
      <div className="mb-6 flex items-center justify-between"><h1 className="text-3xl font-semibold tracking-tight">Packages</h1>
        <button className={btnPrimary} onClick={() => { setErrors({}); setEditing({ form: blank }); }}><Plus size={14} className="mr-1 inline" />New package</button></div>
      <QueryState query={q} isEmpty={(d) => d.length === 0} emptyMessage="No packages yet. Create your first one.">
        {(rows) => (
          <Table caption="Internet packages" rows={rows} rowKey={(r) => r.id} columns={[
            { key: "name", header: "Package", render: (r) => <><div className="font-medium">{r.name}</div><div className="text-xs text-dim">{r.category}</div></> },
            { key: "price", header: "Price", render: (r) => <>{ksh(r.price)}{r.promoPriceKsh !== null && <div className="text-xs text-accent">Promo {ksh(r.promoPriceKsh)}</div>}</> },
            { key: "dur", header: "Duration", render: (r) => formatDuration(r.durationMinutes) },
            { key: "lim", header: "Data / speed", render: (r) => <span className="text-xs text-dim">{r.dataLimitMB ? `${r.dataLimitMB} MB` : "Unlimited"} · {r.downloadSpeedMbps ?? "—"}/{r.uploadSpeedMbps ?? "—"} Mbps</span> },
            { key: "st", header: "Status", render: (r) => <span className={r.isActive ? "text-accent" : "text-dim"}>{r.isActive ? "Active" : "Inactive"}{r.isFeatured ? " · Featured" : ""}</span> },
            { key: "act", header: "", align: "right", render: (r) => <div className="flex justify-end gap-2"><button className={btnSmall} aria-label={`Edit ${r.name}`} onClick={() => { setErrors({}); setEditing({ id: r.id, form: fromPkg(r) }); }}><Pencil size={12} /></button><button className={btnSmall} aria-label={`Delete ${r.name}`} onClick={() => setConfirm(r)}><Trash2 size={12} /></button></div> },
          ]} />
        )}
      </QueryState>

      <Modal open={editing !== null} title={editing?.id ? "Edit package" : "New package"} onClose={() => setEditing(null)}
        footer={<><button type="button" className={btnGhost} onClick={() => setEditing(null)}>Cancel</button><button type="submit" form="pkg-form" className={btnPrimary} disabled={save.isPending}>{save.isPending ? "Saving…" : "Save"}</button></>}>
        {editing && (
          <form id="pkg-form" onSubmit={submit} noValidate>
            {txt("name", "Name")}{txt("description", "Description")}
            <div className="grid grid-cols-2 gap-x-4">{txt("price", "Price (KSh)")}{txt("durationMinutes", "Duration (minutes)")}</div>
            <div className="grid grid-cols-3 gap-x-4">{txt("dataLimitMB", "Data (MB)", "Empty = unlimited")}{txt("downloadSpeedMbps", "Down (Mbps)")}{txt("uploadSpeedMbps", "Up (Mbps)")}</div>
            <div className="grid grid-cols-2 gap-x-4">{txt("category", "Category")}{txt("displayOrder", "Display order")}</div>
            <div className="grid grid-cols-2 gap-x-4">{txt("promoPriceKsh", "Promo price (KSh)", "Optional")}{txt("promoEndsAt", "Promo ends", "Empty = no end", "datetime-local")}</div>
            <label className="mr-6 inline-flex items-center gap-2 text-sm"><input type="checkbox" checked={editing.form.isActive} onChange={(e) => set("isActive", e.target.checked)} />Active</label>
            <label className="inline-flex items-center gap-2 text-sm"><input type="checkbox" checked={editing.form.isFeatured} onChange={(e) => set("isFeatured", e.target.checked)} />Featured</label>
          </form>
        )}
      </Modal>
      <ConfirmDialog open={confirm !== null} danger title="Delete package" busy={del.isPending} confirmLabel="Delete"
        message={`Delete "${confirm?.name ?? ""}"? If customers have bought it, it is deactivated instead so history stays intact.`}
        onCancel={() => setConfirm(null)}
        onConfirm={() => confirm && del.mutate(confirm.id, { onSuccess: (r) => { toast.push(r.deactivated ? "Package had purchases, so it was deactivated" : "Package deleted", "success"); setConfirm(null); }, onError: (e) => toast.push(e.message, "error") })} />
    </>
  );
}
