/** Web-Crypto helpers (available in Node 22 and browsers). No external dependencies. */
const enc = new TextEncoder();
const subtle = globalThis.crypto.subtle;

export const toB64Url = (buf: ArrayBuffer | Uint8Array): string => {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = ""; for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
export const fromB64Url = (s: string): Uint8Array => {
  const p = s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4);
  const bin = atob(p); const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
export const constantTimeEqual = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= (a[i] as number) ^ (b[i] as number);
  return d === 0;
};
export async function hmac(secret: string, data: string): Promise<Uint8Array> {
  const key = await subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await subtle.sign("HMAC", key, enc.encode(data)));
}
export const randomBytes = (n: number): Uint8Array => globalThis.crypto.getRandomValues(new Uint8Array(n));
/** Uniform 6-digit code using rejection sampling (no modulo bias). */
export function randomCode(digits = 6): string {
  let out = "";
  while (out.length < digits) { const b = randomBytes(1)[0] as number; if (b < 250) out += String(b % 10); }
  return out;
}

const PBKDF2_ITER = 150_000;
async function pbkdf2(password: string, salt: Uint8Array, iter: number): Promise<Uint8Array> {
  const key = await subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations: iter }, key, 256));
}
export async function hashPassword(password: string, iter = PBKDF2_ITER): Promise<string> {
  const salt = randomBytes(16);
  return `pbkdf2$${iter}$${toB64Url(salt)}$${toB64Url(await pbkdf2(password, salt, iter))}`;
}
export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  // Always do the work, even for unknown users, so timing does not reveal which emails exist.
  const parts = (stored ?? "pbkdf2$1000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA").split("$");
  const iter = Number(parts[1]); const salt = fromB64Url(parts[2] ?? ""); const want = fromB64Url(parts[3] ?? "");
  const got = await pbkdf2(password, salt, Number.isInteger(iter) && iter > 0 ? iter : PBKDF2_ITER);
  return stored !== null && parts[0] === "pbkdf2" && constantTimeEqual(got, want);
}
