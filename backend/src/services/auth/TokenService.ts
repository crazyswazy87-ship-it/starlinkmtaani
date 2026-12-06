import { constantTimeEqual, fromB64Url, hmac, toB64Url } from "./crypto.ts";

export interface TokenPayload { sub: string; role: "customer" | "admin"; exp: number }

/** Compact signed token: base64url(payload).base64url(HMAC-SHA256). Stateless; expiry is checked on every use. */
export class TokenService {
  constructor(private readonly secret: string, private readonly now: () => Date) {
    if (secret.length < 32) throw new Error("JWT secret must be at least 32 characters");
  }
  async sign(sub: string, role: TokenPayload["role"], ttlSeconds: number): Promise<string> {
    const body = toB64Url(new TextEncoder().encode(JSON.stringify({ sub, role, exp: Math.floor(this.now().getTime() / 1000) + ttlSeconds } satisfies TokenPayload)));
    return `${body}.${toB64Url(await hmac(this.secret, body))}`;
  }
  async verify(token: string | undefined, role: TokenPayload["role"]): Promise<TokenPayload | null> {
    if (!token) return null;
    const [body, sig] = token.split(".");
    if (!body || !sig) return null;
    try {
      if (!constantTimeEqual(await hmac(this.secret, body), fromB64Url(sig))) return null;
      const p = JSON.parse(new TextDecoder().decode(fromB64Url(body))) as Partial<TokenPayload>;
      if (typeof p.sub !== "string" || p.role !== role || typeof p.exp !== "number" || p.exp * 1000 <= this.now().getTime()) return null;
      return { sub: p.sub, role: p.role, exp: p.exp };
    } catch { return null; }
  }
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("="); if (i < 0) continue;
    const k = part.slice(0, i).trim(); if (!k) continue;
    try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* skip malformed */ }
  }
  return out;
}
