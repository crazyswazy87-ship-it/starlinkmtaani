/**
 * Entry point: wires real adapters to the tested services and mounts the framework-independent Dispatcher.
 * NOT exercised end to end (needs Appwrite + Daraja credentials + dependencies installed). Run exactly ONE instance.
 */
import { randomUUID } from "node:crypto";
import express, { type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import { loadEnv } from "./config/env.ts";
import { AppwriteDb } from "./db/AppwriteDb.ts";
import { MpesaService } from "./services/mpesa/MpesaService.ts";
import { NullOmada } from "./services/omada/NullOmada.ts";
import { OmadaExternalPortal } from "./services/omada/OmadaExternalPortal.ts";
import { RewardsService } from "./services/rewards/RewardsService.ts";
import { PaymentService } from "./services/payments/PaymentService.ts";
import { SessionService } from "./services/sessions/SessionService.ts";
import { NotificationService } from "./services/notifications/NotificationService.ts";
import { OtpService } from "./services/auth/OtpService.ts";
import { TokenService } from "./services/auth/TokenService.ts";
import { AdminService } from "./services/admin/AdminService.ts";
import { AfricasTalkingSms, ConsoleSms, type SmsPort } from "./services/sms/SmsPort.ts";
import { ApiHandlers } from "./api/handlers.ts";
import { AccountHandlers } from "./api/accountHandlers.ts";
import { AdminHandlers } from "./api/adminHandlers.ts";
import { Dispatcher, RateLimiter, buildRoutes } from "./api/router.ts";

const env = loadEnv();
const log = (level: string, msg: string, extra: Record<string, unknown> = {}) => console.log(JSON.stringify({ level, msg, ...extra }));
const now = () => new Date();
const newId = () => randomUUID();
const httpFetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => fetch(url, init as RequestInit);

let sms: SmsPort | null = null;
if (env.sms.provider === "console") { if (env.production) throw new Error("SMS_PROVIDER=console logs OTP codes and is refused in production"); sms = new ConsoleSms(); }
else if (env.sms.provider === "africastalking") sms = new AfricasTalkingSms({ username: env.sms.username, apiKey: env.sms.apiKey, senderId: env.sms.senderId, sandbox: env.sms.sandbox }, (u, i) => httpFetch(u, i));
else log("warn", "No SMS provider configured: customer sign-in (OTP) will not work");
const smsOrDisabled: SmsPort = sms ?? { send: async () => false };

const db = new AppwriteDb(env.appwrite, env.appwrite.databaseId);
const omada = env.omada ? new OmadaExternalPortal(env.omada, (u, i) => fetch(u, i as RequestInit) as never) : new NullOmada();
if (!env.omada) log("warn", "OMADA_BASE_URL not set: using the fail-closed NullOmada. Paid customers will NOT be connected.");
const mpesa = new MpesaService({ ...env.mpesa, callbackUrl: `${env.mpesa.publicApiUrl}/api/mpesa/callback/${env.mpesa.callbackSecret}` }, (u, i) => httpFetch(u, i));
const notifier = new NotificationService({ db, sms, now, newId });
const rewards = new RewardsService(db, now);
const sessions = new SessionService({ db, omada, now, newId, notifier });
const payments = new PaymentService({ db, mpesa, rewards, now, newId, notifier, onPaid: async (id) => { await sessions.activate(id); } });
const tokens = new TokenService(env.jwtSecret, now);
const otp = new OtpService({ db, sms: smsOrDisabled, secret: env.jwtSecret, now, newId });
const admin = new AdminService({ db, rewards, sessions, omada, now, newId, integrations: { mpesa: { configured: true, env: env.mpesa.env }, sms: { configured: sms !== null } } });
const api = new ApiHandlers({ db, payments, now, newId, mpesaCallbackSecret: env.mpesa.callbackSecret, contextTtlMs: 2 * 3600_000 });
const dispatcher = new Dispatcher({
  routes: buildRoutes(api, new AccountHandlers({ db, otp, tokens, sessions, admin }), new AdminHandlers(admin, tokens)),
  tokens, allowedOrigins: env.allowedOrigins, limiter: new RateLimiter(() => Date.now()),
  customerActive: async (id) => (await db.getUser(id))?.accountStatus === "active",
  adminActive: async (id) => { const u = await db.getUser(id); return u?.role === "admin" && u.accountStatus === "active"; },
  onError: (e) => log("error", "unhandled", { err: e instanceof Error ? e.message : String(e) }),
});

const app = express();
app.set("trust proxy", 1);
app.use(helmet());
app.use(express.json({ limit: "32kb" }));
app.use((req: Request, res: Response, next: NextFunction) => {
  const origin = req.headers.origin;
  if (origin && env.allowedOrigins.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin); res.setHeader("Vary", "Origin"); res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type"); res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS");
  }
  if (req.method === "OPTIONS") { res.sendStatus(204); return; }
  next();
});
app.get("/healthz", (_q, w) => { w.json({ ok: true }); });

app.use("/api", async (req: Request, res: Response) => {
  const headers: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(req.headers)) headers[k] = Array.isArray(v) ? v.join(",") : v;
  const out = await dispatcher.handle({ method: req.method, path: req.path, query: Object.fromEntries(Object.entries(req.query).filter(([, v]) => typeof v === "string")) as Record<string, string>, body: req.body as unknown, headers, ip: req.ip ?? "unknown" });
  for (const c of out.cookies ?? []) {
    const base = { httpOnly: true, secure: env.production, sameSite: env.cookieSameSite, path: "/" } as const;
    if ("clear" in c) res.clearCookie(c.name, base); else res.cookie(c.name, c.value, { ...base, maxAge: c.maxAgeSec * 1000 });
  }
  res.setHeader("Cache-Control", "no-store");
  res.status(out.status).json(out.body);
});
// Malformed JSON and other parser errors become a clean 400 instead of a stack trace.
app.use((e: unknown, _q: Request, res: Response, _n: NextFunction) => {
  log("warn", "request error", { err: e instanceof Error ? e.message : String(e) });
  res.status(400).json({ ok: false, error: { code: "BAD_REQUEST", message: "Invalid request." } });
});

// ---- background workers (single instance) ----
const every = (ms: number, name: string, fn: () => Promise<unknown>) =>
  setInterval(() => { fn().catch((e: unknown) => log("error", "worker failed", { worker: name, err: e instanceof Error ? e.message : String(e) })); }, ms);
every(30_000, "session-expiry", () => sessions.sweepExpired());
every(30_000, "activation-retry", () => sessions.retryActivations());
every(60_000, "payment-reconcile", () => payments.reconcile(45_000, 5 * 60_000));
every(6 * 3600_000, "points-expiry", () => rewards.expireInactive());

app.listen(env.port, () => log("info", "listening", { port: env.port, omada: omada.describe().adapter, mpesa: env.mpesa.env }));
