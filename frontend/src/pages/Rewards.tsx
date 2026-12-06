import { motion } from "framer-motion";
import { Link, useNavigate } from "react-router-dom";
import { useRewards } from "../api/hooks.ts";
import { usePointsHistory } from "../api/accountHooks.ts";
import { useAuth } from "../context/AuthContext.tsx";
import { usePortal } from "../context/PortalContext.tsx";
import { QueryState } from "../components/ui/QueryState.tsx";
import { btnPrimary } from "../components/ui/styles.ts";
import { formatTime, ksh } from "../utils/format.ts";

export function Rewards() {
  const nav = useNavigate();
  const { contextId } = usePortal();
  const { user, loading } = useAuth();
  const { data, isLoading } = useRewards(user ? contextId : null);
  const history = usePointsHistory(!!user);

  if (loading || (user && isLoading)) return <div className="glass h-56 animate-pulse" aria-busy />;
  if (!user) return (
    <div className="glass p-6 text-center">
      <h1 className="text-xl font-semibold">Star Points</h1>
      <p className="mt-2 text-dim">Earn 1 point for every KSh 10 you spend. Sign in to see and use yours.</p>
      <Link to="/signin?next=/rewards" className={`${btnPrimary} mt-4 inline-block`}>Sign in</Link>
    </div>
  );
  if (!data) return (
    <div className="glass p-6 text-center">
      <h1 className="text-xl font-semibold">Star Points</h1>
      <p className="mt-2 text-dim">Buy a package to start earning. KSh 10 spent = 1 Star Point.</p>
      <Link to="/" className={`${btnPrimary} mt-4 inline-block`}>Get Connected</Link>
    </div>
  );
  const pct = Math.min(100, Math.round((data.available / Math.max(data.minRedemption, 1)) * 100));
  const canRedeem = data.available >= data.minRedemption;
  return (
    <div className="space-y-6">
      <div className="glass p-8 text-center">
        <div className="text-xs uppercase tracking-widest text-dim">Your Star Points</div>
        <motion.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="mt-2 text-6xl font-semibold">{data.available}</motion.div>
        <div className="mt-1 text-accent">{ksh(data.creditValueKsh)} internet credit</div>
        <p className="mt-3 text-dim">Your loyalty is worth more internet.</p>
        <div className="mt-5 h-2 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`Progress to ${data.minRedemption} point minimum`}>
          <motion.div className="h-full bg-accent" initial={{ width: 0 }} animate={{ width: `${pct}%` }} />
        </div>
        <dl className="mt-6 grid grid-cols-2 gap-3 text-sm"><div><dt className="text-dim">Earned</dt><dd>{data.lifetimeEarned}</dd></div><div><dt className="text-dim">Redeemed</dt><dd>{data.lifetimeRedeemed}</dd></div></dl>
        <button disabled={!canRedeem} onClick={() => nav("/?redeem=1")} className={`${btnPrimary} mt-6`}>Redeem Points</button>
        {!canRedeem && <p className="mt-2 text-xs text-dim">You need at least {data.minRedemption} points to redeem.</p>}
      </div>

      <section aria-labelledby="ph">
        <h2 id="ph" className="mb-2 font-semibold">Points history</h2>
        <QueryState query={history} isEmpty={(h) => h.length === 0} emptyMessage="No points activity yet.">
          {(items) => (
            <ul className="space-y-2">{items.map((h) => (
              <li key={h.id} className="glass flex items-center justify-between gap-3 p-4 text-sm">
                <div><div>{h.description}</div><div className="text-xs text-dim">{formatTime(h.createdAt)} · balance {h.newBalance}</div></div>
                <div className={`font-semibold ${h.points >= 0 ? "text-accent" : "text-[var(--danger)]"}`}>{h.points > 0 ? "+" : ""}{h.points}</div>
              </li>
            ))}</ul>
          )}
        </QueryState>
      </section>
    </div>
  );
}
