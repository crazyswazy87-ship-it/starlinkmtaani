import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

type Kind = "success" | "error" | "info";
interface Item { id: number; kind: Kind; message: string }
interface ToastApi { push: (message: string, kind?: Kind) => void }
const Ctx = createContext<ToastApi>({ push: () => undefined });
let seq = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const push = useCallback((message: string, kind: Kind = "info") => {
    const id = ++seq;
    setItems((i) => [...i, { id, kind, message }]);
    setTimeout(() => setItems((i) => i.filter((t) => t.id !== id)), 4500);
  }, []);
  const api = useMemo(() => ({ push }), [push]);
  return (
    <Ctx.Provider value={api}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-4 z-[60] flex flex-col items-center gap-2 px-4">
        {items.map((t) => (
          <div key={t.id} role="status" className={`glass pointer-events-auto max-w-sm !rounded-2xl px-4 py-3 text-sm ${t.kind === "error" ? "!border-[var(--danger)]" : t.kind === "success" ? "!border-accent" : ""}`}>{t.message}</div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
export const useToast = (): ToastApi => useContext(Ctx);
