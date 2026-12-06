import { useEffect, useRef, useState } from "react";
import { Bell } from "lucide-react";
import { useMarkNotificationsRead, useNotifications } from "../api/accountHooks.ts";
import { formatTime } from "../utils/format.ts";

export function NotificationBell() {
  const q = useNotifications(true);
  const mark = useMarkNotificationsRead();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const items = q.data ?? [];
  const unread = items.filter((n) => !n.read).length;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown); document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const toggle = () => { if (!open && unread > 0) mark.mutate(); setOpen((o) => !o); };

  return (
    <div ref={ref} className="relative">
      <button onClick={toggle} aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`} aria-expanded={open} aria-haspopup="true"
        className="relative rounded-full p-2 text-dim hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
        <Bell size={18} />
        {unread > 0 && <span className="absolute right-0.5 top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[10px] font-bold text-black">{unread}</span>}
      </button>
      {open && (
        <div role="region" aria-label="Notifications" className="glass absolute right-0 top-full z-20 mt-2 max-h-96 w-80 overflow-y-auto !rounded-2xl p-2">
          {items.length === 0 ? <p className="p-4 text-center text-sm text-dim">No notifications yet.</p> : (
            <ul>{items.map((n) => (
              <li key={n.id} className="rounded-xl px-3 py-2 text-sm hover:bg-white/5">
                <p>{n.message}</p><p className="text-xs text-dim">{formatTime(n.createdAt)}</p>
              </li>
            ))}</ul>
          )}
        </div>
      )}
    </div>
  );
}
