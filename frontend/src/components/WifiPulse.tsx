import { motion } from "framer-motion";
import { Wifi } from "lucide-react";
import { useReducedMotion } from "../hooks/useReducedMotion.ts";

export function WifiPulse({ active }: { active: boolean }) {
  const reduce = useReducedMotion();
  return (
    <div className="relative grid h-24 w-24 place-items-center" aria-hidden>
      {active && !reduce && [0, 1].map((i) => (
        <motion.span key={i} className="absolute inset-0 rounded-full border border-accent"
          initial={{ scale: 0.6, opacity: 0.6 }} animate={{ scale: 1.5, opacity: 0 }}
          transition={{ duration: 2.2, repeat: Infinity, delay: i * 1.1, ease: "easeOut" }} />
      ))}
      <Wifi className={active ? "text-accent" : "text-dim"} size={40} />
    </div>
  );
}
