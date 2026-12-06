import { useEffect, useState, type FormEvent } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { normalizeKenyanPhone } from "@starlink/shared";
import { ApiError } from "../api/client.ts";
import { useRequestOtp, useVerifyOtp } from "../api/accountHooks.ts";
import { useAuth } from "../context/AuthContext.tsx";
import { Field } from "../components/ui/Field.tsx";
import { btnGhost, btnPrimary, inputCls } from "../components/ui/styles.ts";

const safeNext = (n: string | null): string => (n && n.startsWith("/") && !n.startsWith("//") ? n : "/account");

export function SignIn() {
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const { user } = useAuth();
  const reqOtp = useRequestOtp();
  const verify = useVerifyOtp();
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [wait, setWait] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const normalized = normalizeKenyanPhone(phone);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  if (user) return <Navigate to={safeNext(sp.get("next"))} replace />;

  const send = async (e?: FormEvent) => {
    e?.preventDefault(); setErr(null);
    if (!normalized) { setErr("Enter a valid Safaricom number, e.g. 0712 345 678."); return; }
    try { const r = await reqOtp.mutateAsync({ phone: normalized }); setWait(r.retryAfterSeconds); setStep("code"); }
    catch (x) { setErr(x instanceof ApiError ? x.message : "Couldn't send the code. Try again."); }
  };
  const confirm = async (e: FormEvent) => {
    e.preventDefault(); setErr(null);
    if (!normalized || !/^\d{4,8}$/.test(code)) { setErr("Enter the code we sent you."); return; }
    try { await verify.mutateAsync({ phone: normalized, code }); nav(safeNext(sp.get("next")), { replace: true }); }
    catch (x) { setErr(x instanceof ApiError ? x.message : "That code didn't work. Try again."); }
  };

  return (
    <div className="glass p-6">
      <h1 className="text-2xl font-semibold tracking-tight">Sign in</h1>
      <p className="mb-5 mt-1 text-sm text-dim">Use your phone number to see your Star Points and purchases. No password needed.</p>
      {step === "phone" ? (
        <form onSubmit={(e) => void send(e)} noValidate>
          <Field label="Phone number" error={err ?? undefined}>{(p) => <input {...p} className={inputCls} inputMode="tel" autoComplete="tel" placeholder="07XX XXX XXX" value={phone} onChange={(e) => setPhone(e.target.value)} />}</Field>
          <button className={`${btnPrimary} w-full`} disabled={reqOtp.isPending}>{reqOtp.isPending ? "Sending…" : "Send code"}</button>
        </form>
      ) : (
        <form onSubmit={(e) => void confirm(e)} noValidate>
          <p className="mb-3 text-sm text-dim">We sent a code to {phone}.</p>
          <Field label="Verification code" error={err ?? undefined}>{(p) => <input {...p} className={inputCls} inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />}</Field>
          <button className={`${btnPrimary} w-full`} disabled={verify.isPending}>{verify.isPending ? "Checking…" : "Verify and sign in"}</button>
          <div className="mt-3 flex justify-between text-sm">
            <button type="button" className={btnGhost} onClick={() => { setStep("phone"); setCode(""); setErr(null); }}>Change number</button>
            <button type="button" className={btnGhost} disabled={wait > 0 || reqOtp.isPending} onClick={() => void send()}>{wait > 0 ? `Resend in ${wait}s` : "Resend code"}</button>
          </div>
        </form>
      )}
    </div>
  );
}
