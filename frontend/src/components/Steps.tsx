const LABELS = ["Select", "Pay", "Connect"] as const;
export function Steps({ current }: { current: 0 | 1 | 2 }) {
  return (
    <ol className="mb-6 flex items-center gap-2 text-xs uppercase tracking-widest" aria-label="Progress">
      {LABELS.map((l, i) => (
        <li key={l} className={`flex flex-1 items-center gap-2 ${i <= current ? "text-accent" : "text-dim"}`} aria-current={i === current ? "step" : undefined}>
          <span className={`h-2 w-2 rounded-full ${i <= current ? "bg-accent" : "bg-white/20"}`} />{l}
          {i < 2 && <span className="h-px flex-1 bg-white/10" />}
        </li>
      ))}
    </ol>
  );
}
