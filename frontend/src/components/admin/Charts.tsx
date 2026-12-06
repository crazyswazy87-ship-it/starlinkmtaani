import type { DayAmount, DayPoints } from "@starlink/shared";

const W = 640, H = 200, PAD = 28;
const short = (d: string) => d.slice(5);

/** Hand-written SVG bar chart. A visually hidden summary serves screen readers. */
export function BarChart({ data, title }: { data: DayAmount[]; title: string }) {
  const max = Math.max(1, ...data.map((d) => d.amount));
  const bw = (W - PAD * 2) / Math.max(1, data.length);
  const total = data.reduce((s, d) => s + d.amount, 0);
  return (
    <figure className="glass p-5">
      <figcaption className="mb-3 text-sm font-medium">{title}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}. Total KSh ${total.toLocaleString("en-KE")} over ${data.length} days.`} className="h-auto w-full">
        {[0, 0.5, 1].map((t) => <line key={t} x1={PAD} x2={W - PAD} y1={H - PAD - t * (H - PAD * 2)} y2={H - PAD - t * (H - PAD * 2)} stroke="rgba(255,255,255,.08)" />)}
        {data.map((d, i) => {
          const h = (d.amount / max) * (H - PAD * 2);
          return (
            <g key={d.date}>
              <rect x={PAD + i * bw + bw * 0.15} y={H - PAD - h} width={bw * 0.7} height={h} rx={4} fill="var(--accent)" opacity={0.9}><title>{`${d.date}: KSh ${d.amount.toLocaleString("en-KE")}`}</title></rect>
              {(i % 2 === 0 || data.length < 8) && <text x={PAD + i * bw + bw / 2} y={H - 8} textAnchor="middle" fontSize="10" fill="var(--text-dim)">{short(d.date)}</text>}
            </g>
          );
        })}
        <text x={PAD - 4} y={PAD - 8} fontSize="10" fill="var(--text-dim)" textAnchor="start">KSh {max.toLocaleString("en-KE")}</text>
      </svg>
    </figure>
  );
}

export function LineChart({ data, title }: { data: DayPoints[]; title: string }) {
  const max = Math.max(1, ...data.map((d) => Math.max(d.earned, d.redeemed)));
  const x = (i: number) => PAD + (i * (W - PAD * 2)) / Math.max(1, data.length - 1);
  const y = (v: number) => H - PAD - (v / max) * (H - PAD * 2);
  const path = (k: "earned" | "redeemed") => data.map((d, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(d[k]).toFixed(1)}`).join(" ");
  const earned = data.reduce((s, d) => s + d.earned, 0), redeemed = data.reduce((s, d) => s + d.redeemed, 0);
  return (
    <figure className="glass p-5">
      <figcaption className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm font-medium">
        <span>{title}</span>
        <span className="flex gap-4 text-xs text-dim"><span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-accent" />Earned</span><span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-accent2" />Redeemed</span></span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}. ${earned} points earned and ${redeemed} redeemed over ${data.length} days.`} className="h-auto w-full">
        {[0, 0.5, 1].map((t) => <line key={t} x1={PAD} x2={W - PAD} y1={H - PAD - t * (H - PAD * 2)} y2={H - PAD - t * (H - PAD * 2)} stroke="rgba(255,255,255,.08)" />)}
        <path d={path("earned")} fill="none" stroke="var(--accent)" strokeWidth={2.5} strokeLinejoin="round" />
        <path d={path("redeemed")} fill="none" stroke="var(--accent-2)" strokeWidth={2.5} strokeLinejoin="round" strokeDasharray="5 4" />
        {data.map((d, i) => (i % 2 === 0 || data.length < 8) && <text key={d.date} x={x(i)} y={H - 8} textAnchor="middle" fontSize="10" fill="var(--text-dim)">{short(d.date)}</text>)}
        <text x={PAD - 4} y={PAD - 8} fontSize="10" fill="var(--text-dim)">{max} pts</text>
      </svg>
    </figure>
  );
}
