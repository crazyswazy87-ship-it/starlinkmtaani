import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import { Gift, LifeBuoy } from "lucide-react";
import { usePackages } from "../api/hooks.ts";
import { DEFAULT_BRANDING, useBranding } from "../api/accountHooks.ts";
import { usePortal } from "../context/PortalContext.tsx";
import { PackageCard } from "../components/PackageCard.tsx";
import { WifiPulse } from "../components/WifiPulse.tsx";
import { Steps } from "../components/Steps.tsx";

export function Home() {
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const redeem = sp.get("redeem") === "1";
  const { data, isLoading, error, refetch } = usePackages();
  const { hasClient, ready } = usePortal();
  const { data: branding } = useBranding();
  const brand = branding ?? DEFAULT_BRANDING;
  const [sel, setSel] = useState<string | null>(null);

  return (
    <>
      <motion.section initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }} className="mb-10 flex flex-col items-center text-center">
        <WifiPulse active={hasClient} />
        <h1 className="mt-4 text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">Internet that moves with you.</h1>
        <p className="mt-3 text-dim">Choose your connection. Pay with M-Pesa. Get online instantly.</p>
        {ready && !hasClient && <p role="status" className="mt-3 rounded-full bg-white/5 px-3 py-1 text-xs text-dim">Open this page from the Wi-Fi sign-in prompt to get connected.</p>}
      </motion.section>

      {redeem && (
        <div role="status" className="glass mb-5 flex items-start gap-3 p-4 text-sm">
          <Gift size={18} className="mt-0.5 shrink-0 text-accent" />
          <p>Pick a package, then apply your Star Points at checkout.</p>
        </div>
      )}

      <Steps current={0} />
      <h2 className="mb-3 text-lg font-semibold">Choose a package</h2>

      {isLoading && <div className="grid grid-cols-2 gap-3" aria-busy>{Array.from({ length: 4 }, (_, i) => <div key={i} className="glass h-28 animate-pulse" />)}</div>}
      {error && <div role="alert" className="glass p-5 text-sm">Couldn't load packages. <button className="text-accent underline" onClick={() => void refetch()}>Retry</button></div>}
      {data && data.length === 0 && <div className="glass p-5 text-sm text-dim">No packages are available right now. Please contact support.</div>}
      {data && data.length > 0 && (
        <div className="grid grid-cols-2 gap-3">
          {data.map((p) => <PackageCard key={p.id} pkg={p} selected={sel === p.id} onSelect={() => setSel(p.id)} />)}
        </div>
      )}
      <button disabled={!sel} onClick={() => sel && nav(`/checkout/${sel}${redeem ? "?redeem=1" : ""}`)}
        className="mt-6 w-full rounded-full bg-accent py-4 font-semibold text-black transition disabled:opacity-40">Get Connected</button>

      <section aria-labelledby="support" className="glass mt-10 p-5 text-sm">
        <h2 id="support" className="mb-2 flex items-center gap-2 font-semibold"><LifeBuoy size={16} className="text-accent" />Need help?</h2>
        <p className="text-dim">{brand.businessName} support</p>
        {brand.supportPhone && <p className="mt-1">Call or WhatsApp: <a className="text-accent" href={`tel:${brand.supportPhone.replace(/\s/g, "")}`}>{brand.supportPhone}</a></p>}
        {brand.supportContact && <p className="mt-1">{brand.supportContact}</p>}
        {!brand.supportPhone && !brand.supportContact && <p className="mt-1 text-dim">Ask the venue staff for assistance.</p>}
        <p className="mt-3 text-xs text-dim">Paid but not connected? Keep this page open. We'll finish activating you automatically. Please don't pay twice.</p>
      </section>
    </>
  );
}
