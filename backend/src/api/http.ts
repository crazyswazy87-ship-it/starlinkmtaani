import { ServiceError } from "../services/errors.ts";

export interface HttpReq { body: unknown; query: Record<string, string>; params: Record<string, string>; customerId: string | null; adminId: string | null; ip: string }
export type CookieOp = { name: string; value: string; maxAgeSec: number } | { name: string; clear: true };
export interface HttpRes { status: number; body: unknown; cookies?: CookieOp[] }

export const ok = (data: unknown, extra: Partial<HttpRes> = {}): HttpRes => ({ status: 200, body: { ok: true, data }, ...extra });
export const err = (status: number, code: string, message: string): HttpRes => ({ status, body: { ok: false, error: { code, message } } });
export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const bad = (m: string): never => { throw new ServiceError(400, "BAD_REQUEST", m); };
export const bodyObj = (r: HttpReq): Record<string, unknown> => (isObj(r.body) ? r.body : bad("Invalid request body"));
export function str(o: Record<string, unknown>, k: string, max = 200): string {
  const v = o[k]; if (typeof v !== "string") return bad(`${k} must be text`); if (v.length > max) return bad(`${k} is too long`); return v;
}
export const optStr = (o: Record<string, unknown>, k: string, max = 200): string => (o[k] === undefined || o[k] === null ? "" : str(o, k, max));
export function int(o: Record<string, unknown>, k: string): number {
  const v = o[k]; if (typeof v !== "number" || !Number.isSafeInteger(v)) return bad(`${k} must be a whole number`); return v;
}
export function nullInt(o: Record<string, unknown>, k: string): number | null { return o[k] === null || o[k] === undefined ? null : int(o, k); }
export function bool(o: Record<string, unknown>, k: string): boolean { const v = o[k]; if (typeof v !== "boolean") return bad(`${k} must be true or false`); return v; }
export function nullIso(o: Record<string, unknown>, k: string): string | null {
  const v = o[k]; if (v === null || v === undefined || v === "") return null;
  if (typeof v !== "string" || Number.isNaN(Date.parse(v))) return bad(`${k} must be a valid date`); return new Date(v).toISOString();
}
