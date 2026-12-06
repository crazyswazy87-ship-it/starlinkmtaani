import { motion } from "framer-motion";
import { Star, Tag } from "lucide-react";
import { effectivePrice, type InternetPackage } from "@starlink/shared";
import { formatDuration, ksh } from "../utils/format.ts";

export function PackageCard({ pkg, selected, onSelect }: { pkg: InternetPackage; selected: boolean; onSelect: () => void }) {
  const price = effectivePrice(pkg, new Date()); // display only; backend recomputes at purchase
  const promo = price !== pkg.price;
  return (
    <motion.button type="button" onClick={onSelect} whileTap={{ scale: 0.97 }} whileHover={{ y: -2 }}
      aria-pressed={selected}
      className={`glass relative p-5 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${selected ? "!border-accent" : ""}`}>
      {promo ? <span className="absolute right-4 top-4 flex items-center gap-1 text-[11px] text-accent"><Tag size={12} />Offer</span>
        : pkg.isFeatured && <span className="absolute right-4 top-4 flex items-center gap-1 text-[11px] text-accent"><Star size={12} />Popular</span>}
      <div className="flex items-baseline gap-2">
        <span className="text-2xl font-semibold tracking-tight">{ksh(price)}</span>
        {promo && <s className="text-sm text-dim" aria-label={`was ${ksh(pkg.price)}`}>{ksh(pkg.price)}</s>}
      </div>
      <div className="mt-1 font-medium">{pkg.name}</div>
      <div className="text-sm text-dim">{formatDuration(pkg.durationMinutes)}{pkg.dataLimitMB ? ` · ${pkg.dataLimitMB} MB` : " · unlimited data"}</div>
    </motion.button>
  );
}
