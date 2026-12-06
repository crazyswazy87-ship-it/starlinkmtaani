import { useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams, Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { computeSplit, effectivePrice, normalizeKenyanPhone, DEFAULT_REWARD_SETTINGS } from "@starlink/shared";
import { ApiError } from "../api/client.ts";
import { useInitiatePayment, usePackages, useRewards } from "../api/hooks.ts";
import { useAuth } from "../context/AuthContext.tsx";
import { usePortal } from "../context/PortalContext.tsx";
import { Steps } from "../components/Steps.tsx";
import { formatDuration, ksh } from "../utils/format.ts";

export function Checkout() {
  const { packageId } = useParams();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const { contextId, hasClient } = usePortal();
  const { user } = useAuth();
  const { data: pkgs } = usePackages();
  const { data: rewards } = useRewards(user ? contextId : null);
  const pay = useInitiatePayment();
  const [phone, setPhone] = useState("");
  const [usePoints, setUsePoints] = useState(sp.get("redeem") === "1");
  const [err, setErr] = useState<string | null>(null);

  const pkg = pkgs?.find((p) => p.id === packageId);
  const price = pkg ? effectivePrice(pkg, new Date()) : 0; // preview only; backend is authoritative
  const normalized = normalizeKenyanPhone(phone);
  const pointsToUse = useMemo(() => {
    if (!pkg || !rewards || !usePoints) return 0;
    return Math.min(rewards.available, Math.floor(price / DEFAULT_REWARD_SETTINGS.redeemValueKsh));
  }, [pkg, rewards, usePoints, price]);
  const split = pkg && rewards ? computeSplit(price, pointsToUse, rewards.available, { ...DEFAULT_REWARD_SETTINGS, minRedemptionPoints: rewards.minRedemption }) : null;
  const mpesaAmount = split?.ok ? split.split.mpesaAmount : price;
  const needsPhone = mpesaAmount > 0;

  if (!pkg) return <div className="glass p-5">Package not found. <Link className="text-accent underline" to="/">Back</Link></div>;

  const submit = async () => {
    setErr(null);
    if (!contextId || !hasClient) { setErr("We couldn't detect your device. Reconnect to the Wi-Fi and try again."); return; }
    if (needsPhone && !normalized) { setErr("Enter a valid Safaricom number, e.g. 0712 345 678."); return; }
    try {
      const r = await pay.mutateAsync({ contextId, packageId: pkg.id, phone: normalized ?? "", pointsToUse: split?.ok ? split.split.pointsUsed : 0 });
      nav(`/connect/${r.purchaseId}`);
    } catch (e) { setErr(e instanceof ApiError ? e.message : "Something went wrong. Please try again."); }
  };

  return (
    <>
      <Steps current={1} />
      <Link to="/" className="mb-4 inline-flex items-center gap-1 text-sm text-dim"><ArrowLeft size={14} />Back to packages</Link>
      <div className="glass mb-4 flex items-center justify-between p-5">
        <div><div className="font-semibold">{pkg.name}</div><div className="text-sm text-dim">Valid for {formatDuration(pkg.durationMinutes)}</div></div>
        <div className="text-right">
          <div className="text-2xl font-semibold text-accent">{ksh(price)}</div>
          {price !== pkg.price && <s className="text-xs text-dim">{ksh(pkg.price)}</s>}
        </div>
      </div>

      {!user && (
        <div className="glass mb-4 p-4 text-sm">
          Have Star Points? <Link className="text-accent underline" to={`/signin?next=${encodeURIComponent(`/checkout/${pkg.id}?redeem=1`)}`}>Sign in</Link> to use them.
        </div>
      )}
      {user && rewards && rewards.available >= rewards.minRedemption && (
        <label className="glass mb-4 flex items-center justify-between gap-3 p-5 text-sm">
          <span>Use Star Points <span className="text-dim">({rewards.available} available)</span></span>
          <input type="checkbox" checked={usePoints} onChange={(e) => setUsePoints(e.target.checked)} className="h-5 w-5 accent-[var(--accent)]" />
        </label>
      )}
      {split && !split.ok && usePoints && <p role="alert" className="mb-3 text-sm text-[var(--danger)]">Points can't be applied to this package.</p>}

      {needsPhone && (
        <>
          <label htmlFor="phone" className="mb-2 block text-sm text-dim">M-PESA phone number</label>
          <input id="phone" inputMode="tel" autoComplete="tel" placeholder="07XX XXX XXX" value={phone} onChange={(e) => setPhone(e.target.value)}
            aria-invalid={phone !== "" && !normalized}
            className="glass w-full bg-transparent px-5 py-4 outline-none focus:!border-accent" />
        </>
      )}
      {err && <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{err}</p>}
      <button onClick={() => void submit()} disabled={pay.isPending}
        className="mt-5 w-full rounded-full bg-accent py-4 font-semibold text-black disabled:opacity-50">
        {pay.isPending ? "Sending…" : mpesaAmount > 0 ? `Send M-PESA prompt · ${ksh(mpesaAmount)}` : "Redeem Star Points & connect"}
      </button>
      <p className="mt-3 text-center text-xs text-dim">You'll get a prompt on your phone. Enter your M-PESA PIN there. We never see it.</p>
    </>
  );
}
