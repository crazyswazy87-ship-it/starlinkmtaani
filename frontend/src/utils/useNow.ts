import { useEffect, useState } from "react";

/** One shared tick for a whole screen (not one timer per row). Pauses while the tab is hidden and resyncs on return. */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => { if (!document.hidden) setNow(Date.now()); };
    const id = window.setInterval(tick, intervalMs);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(id); document.removeEventListener("visibilitychange", tick); };
  }, [intervalMs]);
  return now;
}
