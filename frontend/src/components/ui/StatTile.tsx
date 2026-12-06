interface Props { label: string; value: string | number; hint?: string | undefined; tone?: "accent" | "danger" | undefined }
export function StatTile({ label, value, hint, tone }: Props) {
  const color = tone === "danger" ? "text-[var(--danger)]" : tone === "accent" ? "text-accent" : "";
  return (
    <div className="glass p-5">
      <div className="text-xs uppercase tracking-wider text-dim">{label}</div>
      <div className={`mt-1 text-2xl font-semibold tracking-tight ${color}`}>{value}</div>
      {hint && <div className="mt-1 text-xs text-dim">{hint}</div>}
    </div>
  );
}
