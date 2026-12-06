import { useState, type FormEvent } from "react";
import { Navigate } from "react-router-dom";
import { useAdminLogin } from "../../api/adminHooks.ts";
import { useAdminAuth } from "../../context/AdminAuthContext.tsx";
import { Field } from "../../components/ui/Field.tsx";
import { btnPrimary, inputCls } from "../../components/ui/styles.ts";

export function AdminLogin() {
  const { admin } = useAdminAuth();
  const login = useAdminLogin();
  const [email, setEmail] = useState(""); const [password, setPassword] = useState("");
  if (admin) return <Navigate to="/admin" replace />;
  const submit = (e: FormEvent) => { e.preventDefault(); login.mutate({ email: email.trim(), password }); };
  return (
    <div className="grid min-h-dvh place-items-center px-4">
      <div className="aurora" />
      <form onSubmit={submit} className="glass w-full max-w-sm p-8">
        <h1 className="mb-1 text-2xl font-semibold">Admin sign in</h1>
        <p className="mb-6 text-sm text-dim">STARLINK MTAANI control panel</p>
        <Field label="Email">{(p) => <input {...p} type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} />}</Field>
        <Field label="Password">{(p) => <input {...p} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} className={inputCls} />}</Field>
        {login.isError && <p role="alert" className="mb-3 text-sm text-[var(--danger)]">{login.error.message}</p>}
        <button className={`${btnPrimary} w-full`} disabled={login.isPending}>{login.isPending ? "Signing in…" : "Sign in"}</button>
      </form>
    </div>
  );
}
