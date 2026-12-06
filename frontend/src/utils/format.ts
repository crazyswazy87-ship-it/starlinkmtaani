import { TIMEZONE } from "@starlink/shared";

export const ksh = (n: number) => `KSh ${n.toLocaleString("en-KE")}`;

export function formatDuration(mins: number): string {
  if (mins < 60) return `${mins} minutes`;
  if (mins < 1440) { const h = mins / 60; return `${Number.isInteger(h) ? h : h.toFixed(1)} ${h === 1 ? "hour" : "hours"}`; }
  const d = mins / 1440; return `${Number.isInteger(d) ? d : d.toFixed(1)} ${d === 1 ? "day" : "days"}`;
}
export const formatTime = (iso: string) =>
  new Date(iso).toLocaleString("en-KE", { timeZone: TIMEZONE, dateStyle: "medium", timeStyle: "short" });

export function remaining(expiryIso: string, now: number): string {
  const s = Math.max(0, Math.floor((new Date(expiryIso).getTime() - now) / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : `${h}h ${m}m`;
}

export const formatDate = (iso: string) => new Date(iso).toLocaleDateString("en-KE", { timeZone: TIMEZONE, dateStyle: "medium" });

/** ISO -> value for <input type="datetime-local">. */
export function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
export const fromLocalInput = (v: string): string | null => (v ? new Date(v).toISOString() : null);

/** "" -> null, integer string -> number, anything else -> NaN. */
export function toInt(s: string): number | null {
  const t = s.trim();
  if (t === "") return null;
  return /^-?\d+$/.test(t) ? Number(t) : Number.NaN;
}
