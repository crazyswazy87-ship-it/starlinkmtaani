import { ServiceError } from "../services/errors.ts";
import type { TokenService } from "../services/auth/TokenService.ts";
import { parseCookies } from "../services/auth/TokenService.ts";
import { ApiHandlers } from "./handlers.ts";
import { AccountHandlers, CUSTOMER_COOKIE } from "./accountHandlers.ts";
import { AdminHandlers, ADMIN_COOKIE } from "./adminHandlers.ts";
import { err, type HttpReq, type HttpRes } from "./http.ts";

/** Fixed-window in-memory limiter. Single-instance only (same constraint as the rest of the backend). */
export class RateLimiter {
  private hits = new Map<string, { n: number; resetAt: number }>();
  constructor(private readonly now: () => number) {}
  /** Returns true if the request is allowed. */
  allow(key: string, max: number, windowMs: number): boolean {
    const t = this.now(); const h = this.hits.get(key);
    if (!h || h.resetAt <= t) { this.hits.set(key, { n: 1, resetAt: t + windowMs }); if (this.hits.size > 50_000) this.sweep(t); return true; }
    h.n++; return h.n <= max;
  }
  private sweep(t: number) { for (const [k, v] of this.hits) if (v.resetAt <= t) this.hits.delete(k); }
}

type Auth = "none" | "customer" | "customer_optional" | "admin";
interface Route { method: "GET" | "POST" | "PUT" | "DELETE"; pattern: string; auth: Auth; handler: (r: HttpReq) => Promise<HttpRes>; csrf?: boolean; limit?: { max: number; windowMs: number; byBodyField?: string } }
export interface RawRequest { method: string; path: string; query: Record<string, string>; body: unknown; headers: Record<string, string | undefined>; ip: string }

export function buildRoutes(api: ApiHandlers, acct: AccountHandlers, adm: AdminHandlers): Route[] {
  const MIN = 60_000;
  return [
    { method: "GET", pattern: "/packages", auth: "none", handler: () => api.packages(), limit: { max: 120, windowMs: MIN } },
    { method: "GET", pattern: "/branding", auth: "none", handler: () => acct.branding(), limit: { max: 120, windowMs: MIN } },
    { method: "POST", pattern: "/portal/context", auth: "none", handler: (r) => api.createContext(r), limit: { max: 30, windowMs: MIN } },
    { method: "POST", pattern: "/payments/initiate", auth: "customer_optional", handler: (r) => api.initiate(r), limit: { max: 10, windowMs: MIN } },
    { method: "GET", pattern: "/purchases/:id", auth: "none", handler: (r) => api.purchaseStatus(r), limit: { max: 120, windowMs: MIN } },
    { method: "GET", pattern: "/rewards/me", auth: "customer_optional", handler: (r) => api.rewards(r), limit: { max: 60, windowMs: MIN } },
    { method: "POST", pattern: "/mpesa/callback/:secret", auth: "none", csrf: false, handler: (r) => api.mpesaCallback(r) },

    { method: "POST", pattern: "/auth/otp/request", auth: "none", handler: (r) => acct.otpRequest(r), limit: { max: 5, windowMs: 10 * MIN } },
    { method: "POST", pattern: "/auth/otp/verify", auth: "none", handler: (r) => acct.otpVerify(r), limit: { max: 10, windowMs: 10 * MIN } },
    { method: "POST", pattern: "/auth/logout", auth: "none", handler: () => acct.logout() },
    { method: "GET", pattern: "/me", auth: "customer_optional", handler: (r) => acct.me(r) },
    { method: "PUT", pattern: "/me", auth: "customer", handler: (r) => acct.updateMe(r) },
    { method: "GET", pattern: "/account", auth: "customer", handler: (r) => acct.account(r) },
    { method: "GET", pattern: "/account/receipts", auth: "customer", handler: (r) => acct.receipts(r) },
    { method: "GET", pattern: "/rewards/history", auth: "customer", handler: (r) => acct.rewardsHistory(r) },
    { method: "POST", pattern: "/sessions/reconnect", auth: "customer", handler: (r) => acct.reconnect(r), limit: { max: 10, windowMs: MIN } },
    { method: "GET", pattern: "/notifications", auth: "customer", handler: (r) => acct.notifications(r) },
    { method: "POST", pattern: "/notifications/read", auth: "customer", handler: (r) => acct.markRead(r) },

    { method: "POST", pattern: "/admin/login", auth: "none", handler: (r) => adm.login(r), limit: { max: 5, windowMs: 15 * MIN, byBodyField: "email" } },
    { method: "POST", pattern: "/admin/logout", auth: "none", handler: () => adm.logout() },
    { method: "GET", pattern: "/admin/me", auth: "admin", handler: (r) => adm.me(r) },
    { method: "GET", pattern: "/admin/overview", auth: "admin", handler: () => adm.overview() },
    { method: "GET", pattern: "/admin/packages", auth: "admin", handler: () => adm.packages() },
    { method: "POST", pattern: "/admin/packages", auth: "admin", handler: (r) => adm.createPackage(r) },
    { method: "PUT", pattern: "/admin/packages/:id", auth: "admin", handler: (r) => adm.updatePackage(r) },
    { method: "DELETE", pattern: "/admin/packages/:id", auth: "admin", handler: (r) => adm.deletePackage(r) },
    { method: "GET", pattern: "/admin/customers", auth: "admin", handler: (r) => adm.customers(r) },
    { method: "GET", pattern: "/admin/customers/:id", auth: "admin", handler: (r) => adm.customer(r) },
    { method: "POST", pattern: "/admin/customers/:id/adjust-points", auth: "admin", handler: (r) => adm.adjustPoints(r) },
    { method: "POST", pattern: "/admin/sessions/:id/disconnect", auth: "admin", handler: (r) => adm.disconnect(r) },
    { method: "POST", pattern: "/admin/sessions/:id/extend", auth: "admin", handler: (r) => adm.extend(r) },
    { method: "POST", pattern: "/admin/sessions/:id/retry", auth: "admin", handler: (r) => adm.retrySession(r) },
    { method: "POST", pattern: "/admin/devices/block", auth: "admin", handler: (r) => adm.block(r) },
    { method: "GET", pattern: "/admin/devices/blocked", auth: "admin", handler: () => adm.blocked() },
    { method: "DELETE", pattern: "/admin/devices/:mac", auth: "admin", handler: (r) => adm.unblock(r) },
    { method: "GET", pattern: "/admin/transactions", auth: "admin", handler: (r) => adm.transactions(r) },
    { method: "GET", pattern: "/admin/sessions", auth: "admin", handler: (r) => adm.sessions(r) },
    { method: "GET", pattern: "/admin/network", auth: "admin", handler: () => adm.network() },
    { method: "GET", pattern: "/admin/rewards", auth: "admin", handler: () => adm.rewards() },
    { method: "PUT", pattern: "/admin/rewards/settings", auth: "admin", handler: (r) => adm.saveRewardSettings(r) },
    { method: "POST", pattern: "/admin/rewards/bonus", auth: "admin", handler: (r) => adm.bonus(r) },
    { method: "POST", pattern: "/admin/rewards/promotions", auth: "admin", handler: (r) => adm.createPromotion(r) },
    { method: "PUT", pattern: "/admin/rewards/promotions/:id", auth: "admin", handler: (r) => adm.updatePromotion(r) },
    { method: "GET", pattern: "/admin/settings", auth: "admin", handler: () => adm.settings() },
    { method: "PUT", pattern: "/admin/settings", auth: "admin", handler: (r) => adm.saveSettings(r) },
    { method: "GET", pattern: "/admin/audit", auth: "admin", handler: () => adm.audit() },
  ];
}

function match(pattern: string, path: string): Record<string, string> | null {
  const a = pattern.split("/"), b = path.split("/");
  if (a.length !== b.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < a.length; i++) {
    const p = a[i] as string, v = b[i] as string;
    if (p.startsWith(":")) { try { params[p.slice(1)] = decodeURIComponent(v); } catch { return null; } } else if (p !== v) return null;
  }
  return params;
}

export interface DispatcherDeps {
  routes: Route[]; tokens: TokenService; allowedOrigins: string[]; limiter: RateLimiter;
  customerActive: (id: string) => Promise<boolean>; adminActive: (id: string) => Promise<boolean>;
  onError?: (e: unknown) => void;
}

/** Framework-independent request pipeline: route match -> CSRF -> rate limit -> auth -> handler -> error mapping. */
export class Dispatcher {
  constructor(private readonly d: DispatcherDeps) {}

  async handle(raw: RawRequest): Promise<HttpRes> {
    try {
      const method = raw.method.toUpperCase();
      let found: { route: Route; params: Record<string, string> } | null = null; let pathMatched = false;
      for (const route of this.d.routes) { const params = match(route.pattern, raw.path); if (!params) continue; pathMatched = true; if (route.method === method) { found = { route, params }; break; } }
      if (!found) return pathMatched ? err(405, "METHOD_NOT_ALLOWED", "Method not allowed") : err(404, "NOT_FOUND", "Not found");
      const { route, params } = found;

      if (method !== "GET" && route.csrf !== false) {
        const origin = raw.headers["origin"];
        if (!origin || !this.d.allowedOrigins.includes(origin)) return err(403, "CSRF", "Request origin not allowed.");
      }
      if (route.limit) {
        const field = route.limit.byBodyField; const extra = field && typeof raw.body === "object" && raw.body !== null ? String((raw.body as Record<string, unknown>)[field] ?? "").toLowerCase().slice(0, 100) : "";
        if (!this.d.limiter.allow(`${route.method} ${route.pattern}:${raw.ip}:${extra}`, route.limit.max, route.limit.windowMs)) return err(429, "RATE_LIMITED", "Too many requests. Please slow down.");
      }

      const cookies = parseCookies(raw.headers["cookie"]);
      let customerId: string | null = null, adminId: string | null = null;
      if (route.auth === "customer" || route.auth === "customer_optional") {
        const t = await this.d.tokens.verify(cookies[CUSTOMER_COOKIE], "customer");
        if (t && (await this.d.customerActive(t.sub))) customerId = t.sub;
        if (!customerId && route.auth === "customer") return err(401, "UNAUTHORIZED", "Please sign in.");
      }
      if (route.auth === "admin") {
        const t = await this.d.tokens.verify(cookies[ADMIN_COOKIE], "admin");
        if (!t || !(await this.d.adminActive(t.sub))) return err(401, "UNAUTHORIZED", "Sign in as admin.");
        adminId = t.sub;
      }
      return await route.handler({ body: raw.body, query: raw.query, params, customerId, adminId, ip: raw.ip });
    } catch (e) {
      if (e instanceof ServiceError) return err(e.status, e.code, e.message);
      this.d.onError?.(e);
      return err(500, "INTERNAL", "Something went wrong.");
    }
  }
}
