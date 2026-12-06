import { useEffect, useState, type FormEvent } from "react";
import type { AdminSettings as S, AdminSettingsInput } from "@starlink/shared";
import { useAdminSettings, useSaveSettings } from "../../api/adminHooks.ts";
import { Field } from "../../components/ui/Field.tsx";
import { QueryState } from "../../components/ui/QueryState.tsx";
import { useToast } from "../../components/ui/Toast.tsx";
import { btnPrimary, inputCls } from "../../components/ui/styles.ts";

function Status({ ok, label, detail }: { ok: boolean; label: string; detail: string }) {
  return <li className="flex items-center justify-between gap-3 py-3"><span><span className="font-medium">{label}</span><span className="block text-xs text-dim">{detail}</span></span><span className={`rounded-full px-3 py-1 text-xs ${ok ? "bg-accent/20 text-accent" : "bg-white/10 text-dim"}`}>{ok ? "Configured" : "Not configured"}</span></li>;
}

function Body({ s }: { s: S }) {
  const save = useSaveSettings(); const toast = useToast();
  const toForm = (x: S): AdminSettingsInput => ({ businessName: x.businessName, tagline: x.tagline, supportContact: x.supportContact, supportPhone: x.supportPhone, sessionExpiryRetrySeconds: x.sessionExpiryRetrySeconds, smsEnabled: x.smsEnabled });
  const [f, setF] = useState<AdminSettingsInput>(toForm(s)); const [err, setErr] = useState<string | undefined>();
  useEffect(() => setF(toForm(s)), [s]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!f.businessName.trim()) return setErr("Business name is required");
    if (!Number.isInteger(f.sessionExpiryRetrySeconds) || f.sessionExpiryRetrySeconds < 5) return setErr("Retry delay must be at least 5 seconds");
    setErr(undefined);
    save.mutate(f, { onSuccess: () => toast.push("Settings saved", "success"), onError: (x) => toast.push(x.message, "error") });
  };
  const text = (k: "businessName" | "tagline" | "supportContact" | "supportPhone", label: string) => <Field label={label}>{(p) => <input {...p} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} className={inputCls} />}</Field>;
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <form onSubmit={submit} className="glass p-5" noValidate>
        <h2 className="mb-3 font-semibold">Portal & business</h2>
        {text("businessName", "Business name")}{text("tagline", "Tagline")}{text("supportContact", "Support email / WhatsApp")}{text("supportPhone", "Support phone")}
        <Field label="Retry disconnect after (seconds)" error={err}>{(p) => <input {...p} inputMode="numeric" value={f.sessionExpiryRetrySeconds} onChange={(e) => setF({ ...f, sessionExpiryRetrySeconds: Number(e.target.value) })} className={inputCls} />}</Field>
        <label className="mb-4 flex items-center gap-2 text-sm"><input type="checkbox" checked={f.smsEnabled} onChange={(e) => setF({ ...f, smsEnabled: e.target.checked })} />Send SMS notifications (needs an SMS provider)</label>
        <button className={btnPrimary} disabled={save.isPending}>Save settings</button>
      </form>
      <section className="glass p-5" aria-label="Integrations">
        <h2 className="mb-1 font-semibold">Integrations</h2>
        <p className="mb-2 text-xs text-dim">Secrets are set as server environment variables and are never shown here.</p>
        <ul className="divide-y divide-white/10">
          <Status ok={s.integrations.mpesa.configured} label="M-Pesa (Daraja)" detail={`Environment: ${s.integrations.mpesa.env}`} />
          <Status ok={s.integrations.omada.configured} label="TP-Link Omada" detail={`Adapter: ${s.integrations.omada.adapter}`} />
          <Status ok={s.integrations.sms.configured} label="SMS provider" detail="Optional" />
        </ul>
      </section>
    </div>
  );
}
export function AdminSettings() {
  const q = useAdminSettings();
  return <><h1 className="mb-6 text-3xl font-semibold tracking-tight">Settings</h1><QueryState query={q}>{(s) => <Body s={s} />}</QueryState></>;
}
