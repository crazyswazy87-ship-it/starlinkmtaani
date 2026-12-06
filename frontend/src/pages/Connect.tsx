import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { usePurchaseStatus } from "../api/hooks.ts";
import { WifiPulse } from "../components/WifiPulse.tsx";
import { Steps } from "../components/Steps.tsx";
import { formatTime, remaining } from "../utils/format.ts";

export function Connect() {
  const { purchaseId } = useParams();
  const { data, error } = usePurchaseStatus(purchaseId);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []); // display only

  if (error) return <div role="alert" className="glass p-5">Can't check your status right now. Your payment is safe; this page will retry.</div>;
  if (!data) return <div className="glass h-40 animate-pulse" aria-busy />;

  const c = data.connection;
  const copy = {
    waiting_payment: ["Check your phone", "Enter your M-PESA PIN to complete payment."],
    activating: ["Payment received.", "We're activating your connection."],
    active: ["You're connected!", "Enjoy your STARLINK MTAANI internet."],
    failed: ["Payment didn't go through.", "No charge was made. You can try again."],
    expired: ["Your internet session has ended.", "Purchase another package to stay connected."],
  }[c];

  return (
    <>
      <Steps current={c === "active" ? 2 : 1} />
      <div className="glass flex flex-col items-center p-8 text-center" role="status" aria-live="polite">
        <WifiPulse active={c === "active" || c === "activating"} />
        <h1 className="mt-4 text-2xl font-semibold">{copy[0]}</h1>
        <p className="mt-1 text-dim">{copy[1]}</p>
        {c === "active" && data.expiryTime && data.startTime && (
          <dl className="mt-6 grid w-full grid-cols-2 gap-3 text-left text-sm">
            <div><dt className="text-dim">Package</dt><dd>{data.packageName}</dd></div>
            <div><dt className="text-dim">Remaining</dt><dd>{remaining(data.expiryTime, now)}</dd></div>
            <div><dt className="text-dim">Started</dt><dd>{formatTime(data.startTime)}</dd></div>
            <div><dt className="text-dim">Expires</dt><dd>{formatTime(data.expiryTime)}</dd></div>
            {data.pointsEarned > 0 && <div className="col-span-2 text-accent">You earned {data.pointsEarned} Star Points{data.pointsBalance !== null && ` · balance ${data.pointsBalance}`}</div>}
          </dl>
        )}
        {(c === "failed" || c === "expired") && <Link to="/" className="mt-6 rounded-full bg-accent px-6 py-3 font-semibold text-black">Choose a package</Link>}
      </div>
    </>
  );
}
