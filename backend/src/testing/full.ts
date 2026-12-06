import { setup, pkg } from "./fixtures.ts";
import { TokenService } from "../services/auth/TokenService.ts";
import { OtpService } from "../services/auth/OtpService.ts";
import { hashPassword } from "../services/auth/crypto.ts";
import { AdminService } from "../services/admin/AdminService.ts";
import { NotificationService } from "../services/notifications/NotificationService.ts";
import { PaymentService } from "../services/payments/PaymentService.ts";
import { SessionService } from "../services/sessions/SessionService.ts";
import { ApiHandlers } from "../api/handlers.ts";
import { AccountHandlers } from "../api/accountHandlers.ts";
import { AdminHandlers } from "../api/adminHandlers.ts";
import { Dispatcher, RateLimiter, buildRoutes, type RawRequest } from "../api/router.ts";
import type { SmsPort } from "../services/sms/SmsPort.ts";

export class CaptureSms implements SmsPort {
  sent: Array<{ phone: string; message: string }> = [];
  async send(phone: string, message: string) { this.sent.push({ phone, message }); return true; }
  lastCode(): string { return /(\d{6})/.exec(this.sent.at(-1)?.message ?? "")?.[1] ?? ""; }
}
export const ORIGIN = "https://portal.example.com";
export const SECRET = "x".repeat(40);

/** Everything wired exactly like server.ts, but with in-memory fakes. */
export async function setupFull() {
  const base = setup();
  const { db, clock, mpesa, omada, rewards } = base;
  let id = 1000; const newId = () => `f${++id}`;
  const sms = new CaptureSms();
  const notifier = new NotificationService({ db, sms, now: clock.now, newId });
  const sessions = new SessionService({ db, omada, now: clock.now, newId, notifier, expiryRetryAfterMs: 30_000 });
  const payments = new PaymentService({ db, mpesa, rewards, now: clock.now, newId, notifier, onPaid: async (pid) => { await sessions.activate(pid); } });
  const tokens = new TokenService(SECRET, clock.now);
  const otp = new OtpService({ db, sms, secret: SECRET, now: clock.now, newId });
  const admin = new AdminService({ db, rewards, sessions, omada, now: clock.now, newId, integrations: { mpesa: { configured: true, env: "sandbox" }, sms: { configured: true } } });
  const api = new ApiHandlers({ db, payments, now: clock.now, newId, mpesaCallbackSecret: "cbsecret", contextTtlMs: 7200_000 });
  const acct = new AccountHandlers({ db, otp, tokens, sessions, admin });
  const adm = new AdminHandlers(admin, tokens);
  let t = 0; const limiter = new RateLimiter(() => clock.now().getTime() + t);
  const dispatcher = new Dispatcher({ routes: buildRoutes(api, acct, adm), tokens, allowedOrigins: [ORIGIN], limiter,
    customerActive: async (uid) => (await db.getUser(uid))?.accountStatus === "active", adminActive: async (uid) => { const u = await db.getUser(uid); return u?.role === "admin" && u.accountStatus === "active"; } });
  await db.createUser({ id: "admin1", name: "Boss", phone: null, email: "admin@example.com", role: "admin", accountStatus: "active", passwordHash: await hashPassword("correct horse battery", 1000), createdAt: clock.now().toISOString() });

  const cookies: Record<string, string> = {};
  const call = async (method: string, path: string, body?: unknown, opts: { origin?: string | null; cookie?: boolean; ip?: string; query?: Record<string, string> } = {}) => {
    const headers: Record<string, string | undefined> = {};
    if (opts.origin !== null) headers["origin"] = opts.origin ?? ORIGIN;
    if (opts.cookie !== false) headers["cookie"] = Object.entries(cookies).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("; ");
    const raw: RawRequest = { method, path, query: opts.query ?? {}, body: body ?? null, headers, ip: opts.ip ?? "9.9.9.9" };
    const res = await dispatcher.handle(raw);
    for (const c of res.cookies ?? []) { if ("clear" in c) delete cookies[c.name]; else cookies[c.name] = c.value; }
    return res;
  };
  const data = (r: { body: unknown }) => (r.body as { data: any }).data;
  const code = (r: { body: unknown }) => (r.body as { error?: { code: string } }).error?.code;
  const signIn = async (phone = "0713112926") => {
    await call("POST", "/auth/otp/request", { phone }); return call("POST", "/auth/otp/verify", { phone, code: sms.lastCode() });
  };
  return { ...base, newId, sms, notifier, sessions, payments, tokens, otp, admin, api, acct, adm, dispatcher, limiter, advanceLimiter: (ms: number) => { t += ms; }, call, data, code, cookies, signIn, pkg };
}
export { pkg };
