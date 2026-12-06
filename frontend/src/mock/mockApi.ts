/**
 * DEVELOPMENT-ONLY fake backend so the whole UI can be previewed offline.
 * It never contacts M-Pesa or Omada and grants nothing real. Only reachable when
 * import.meta.env.DEV is true AND VITE_USE_MOCK=true; production builds drop it.
 * Demo logins: customer = any phone + code 123456; admin = admin@example.com / admin123.
 */
import type {
  AdminCustomerDetail, AdminCustomerRow, AdminSessionRow, AdminSessionsResponse, ReceiptItem, ReceiptsResponse, AdminPackageInput, AdminSettings, AdminSettingsInput, AdminTransactionRow, AuditEntry, BlockedDevice,
  InitiatePaymentRequest, InitiatePaymentResponse, InternetPackage, NetworkOverview, NotificationItem, OverviewStats, PointsHistoryItem,
  PortalContextResponse, Promotion, PromotionInput, PurchaseHistoryItem, PurchaseStatusResponse, RewardAdminSettings, RewardsOverview, RewardsSummary, SessionItem,
} from "@starlink/shared";
import { computeSplit, DEFAULT_REWARD_SETTINGS, effectivePrice, normalizeKenyanPhone } from "@starlink/shared";

export class MockHttpError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
const E = (status: number, code: string, msg: string) => new MockHttpError(status, code, msg);
const delay = <T,>(v: T, ms = 200) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const iso = (t: number) => new Date(t).toISOString();
const day = (t: number) => new Date(t + 3 * 3600_000).toISOString().slice(0, 10);
const MIN = 60_000, DAY = 86_400_000;

const mk = (id: string, name: string, price: number, mins: number, featured = false, promo: number | null = null): InternetPackage => ({
  id, name, description: "", price, durationMinutes: mins, dataLimitMB: null, downloadSpeedMbps: null, uploadSpeedMbps: null,
  category: "standard", isActive: true, isFeatured: featured, displayOrder: price, promoPriceKsh: promo, promoEndsAt: null,
});
let packages: InternetPackage[] = [mk("p10", "Quick Access", 10, 30), mk("p20", "Standard", 20, 120), mk("p50", "Daily", 50, 1440, true, 40), mk("p250", "Weekly", 250, 10080), mk("p700", "Monthly", 700, 43200)];

interface MockPurchase { id: string; pkg: InternetPackage; at: number; pointsUsed: number; mpesa: number; customerId: string | null; receipt: string }
const purchases: MockPurchase[] = [];
let signedIn: { id: string; phone: string; name: string | null } | null = null;
let adminIn = false;
let points = 450, earned = 620, redeemed = 170;
const ledger: PointsHistoryItem[] = [
  { id: "l1", type: "purchase_reward", points: 5, previousBalance: 445, newBalance: 450, description: "Points earned on purchase", createdAt: iso(Date.now() - 2 * DAY) },
  { id: "l2", type: "redemption", points: -50, previousBalance: 495, newBalance: 445, description: "Points redeemed for internet", createdAt: iso(Date.now() - 5 * DAY) },
];
let notifications: NotificationItem[] = [{ id: "n1", kind: "points_earned", message: "Congratulations! You've earned 5 Star Points.", read: false, createdAt: iso(Date.now() - 3600_000) }];
let rewardSettings: RewardAdminSettings = { earnUnitKsh: 10, redeemValueKsh: 1, minRedemptionPoints: 20, expiryDays: 0, promotionsEnabled: true };
let promotions: Promotion[] = [{ id: "pr1", name: "Weekend bonus", kind: "bonus_points", bonusPoints: 5, multiplierPercent: 100, isActive: true, startsAt: null, endsAt: null }];
let settings: AdminSettingsInput = { businessName: "STARLINK MTAANI", tagline: "Your Wi-Fi. Your Time. Your Connection.", supportContact: "support@example.com", supportPhone: "0700 000 000", sessionExpiryRetrySeconds: 30, smsEnabled: false };
const blocked: BlockedDevice[] = [];
const audit: AuditEntry[] = [];
const log = (action: string, entityType: string, entityId: string, details: string | null = null) => { audit.unshift({ id: `a${audit.length + 1}`, actorId: "mock-admin", action, entityType, entityId, details, timestamp: iso(Date.now()) }); };

const demoSessions: SessionItem[] = [
  { sessionId: "s1", purchaseId: "d1", packageName: "Daily", status: "active", startTime: iso(Date.now() - 3 * 3600_000), expiryTime: iso(Date.now() + 21 * 3600_000), clientMac: "AA-BB-CC-DD-EE-01" },
  { sessionId: "s2", purchaseId: "d2", packageName: "Standard", status: "expired", startTime: iso(Date.now() - 2 * DAY), expiryTime: iso(Date.now() - 2 * DAY + 120 * MIN), clientMac: "AA-BB-CC-DD-EE-01" },
];
const demoHistory: PurchaseHistoryItem[] = [
  { purchaseId: "d1", packageName: "Daily", price: 50, pointsUsed: 0, mpesaAmount: 50, status: "paid", paymentStatus: "successful", receipt: "SLK1A2B3C", createdAt: iso(Date.now() - 3 * 3600_000) },
  { purchaseId: "d2", packageName: "Standard", price: 20, pointsUsed: 0, mpesaAmount: 20, status: "paid", paymentStatus: "successful", receipt: "SLK9Z8Y7X", createdAt: iso(Date.now() - 2 * DAY) },
];
const rewardsSummary = (): RewardsSummary => ({ available: points, creditValueKsh: points * rewardSettings.redeemValueKsh, lifetimeEarned: earned, lifetimeRedeemed: redeemed, minRedemption: rewardSettings.minRedemptionPoints });

const connectionOf = (p: MockPurchase) => { const age = Date.now() - p.at; return p.mpesa === 0 ? (age < 2500 ? "activating" : "active") : age < 5000 ? "waiting_payment" : age < 8000 ? "activating" : "active"; };
const needAdmin = () => { if (!adminIn) throw E(401, "UNAUTHORIZED", "Sign in as admin"); };
const needCustomer = () => { if (!signedIn) throw E(401, "UNAUTHORIZED", "Please sign in"); return signedIn; };
const q = (path: string) => new URLSearchParams(path.includes("?") ? path.slice(path.indexOf("?") + 1) : "");
const base = (path: string) => (path.includes("?") ? path.slice(0, path.indexOf("?")) : path);

function overview(): OverviewStats {
  const now = Date.now();
  const revenueByDay = Array.from({ length: 14 }, (_, i) => ({ date: day(now - (13 - i) * DAY), amount: 600 + ((i * 137) % 900) }));
  const pointsByDay = Array.from({ length: 14 }, (_, i) => ({ date: day(now - (13 - i) * DAY), earned: 20 + ((i * 11) % 40), redeemed: (i * 7) % 25 }));
  const total = revenueByDay.reduce((s, d) => s + d.amount, 0);
  return { revenue: { total, today: revenueByDay[13]?.amount ?? 0, week: revenueByDay.slice(7).reduce((s, d) => s + d.amount, 0), month: total }, activeClients: 12, totalCustomers: 86, totalSessions: 412, successfulTransactions: 398, failedTransactions: 14, expiredSessions: 380, pointsEarned: pointsByDay.reduce((s, d) => s + d.earned, 0), pointsRedeemed: pointsByDay.reduce((s, d) => s + d.redeemed, 0), outstandingPoints: 3210, outstandingValueKsh: 3210, revenueByDay, pointsByDay };
}
const customers: AdminCustomerRow[] = [
  { id: "c1", name: "Amina W.", phone: "254712345678", points: 450, totalSpent: 1240, activeSessions: 1, status: "active", createdAt: iso(Date.now() - 40 * DAY) },
  { id: "c2", name: null, phone: "254722000111", points: 35, totalSpent: 180, activeSessions: 0, status: "active", createdAt: iso(Date.now() - 9 * DAY) },
  { id: "c3", name: "Brian O.", phone: "254733555222", points: 0, totalSpent: 20, activeSessions: 0, status: "blocked", createdAt: iso(Date.now() - 2 * DAY) },
];

export async function mockApi(rawPath: string, init?: { method?: string; body?: unknown }): Promise<unknown> {
  const path = base(rawPath), method = init?.method ?? "GET", body = init?.body as Record<string, unknown> | undefined;
  const now = new Date();

  // ---- portal / customer ----
  if (path === "/packages") return delay(packages.filter((p) => p.isActive).sort((a, b) => a.displayOrder - b.displayOrder));
  if (path === "/portal/context") return delay<PortalContextResponse>({ contextId: "mock-ctx", hasClient: true });
  if (path === "/branding") return delay({ businessName: settings.businessName, supportContact: settings.supportContact, supportPhone: settings.supportPhone, tagline: settings.tagline });
  if (path === "/rewards/me") return delay(signedIn ? rewardsSummary() : null);
  if (path === "/rewards/history") { needCustomer(); return delay(ledger); }
  if (path === "/me" && method === "GET") return delay(signedIn);
  if (path === "/me" && method === "PUT") { const u = needCustomer(); u.name = String(body?.["name"] ?? ""); return delay(u); }
  if (path === "/auth/otp/request") { if (!normalizeKenyanPhone(String(body?.["phone"] ?? ""))) throw E(400, "BAD_PHONE", "Enter a valid Safaricom number."); return delay({ sent: true, retryAfterSeconds: 30 }); }
  if (path === "/auth/otp/verify") {
    if (body?.["code"] !== "123456") throw E(400, "BAD_CODE", "That code is incorrect. (Mock code is 123456)");
    signedIn = { id: "c1", phone: normalizeKenyanPhone(String(body["phone"])) ?? "254700000000", name: null }; return delay(signedIn);
  }
  if (path === "/auth/logout") { signedIn = null; return delay({}); }
  if (path === "/account/receipts") {
    needCustomer();
    const items: ReceiptItem[] = [...purchases.map((p): ReceiptItem => ({ purchaseId: p.id, packageName: p.pkg.name, price: p.pkg.price, pointsUsed: p.pointsUsed, mpesaAmount: p.mpesa, status: "paid", paymentStatus: p.mpesa ? "successful" : "not_required", receipt: p.receipt, createdAt: iso(p.at), durationMinutes: p.pkg.durationMinutes, sessionStatus: "active", startTime: iso(p.at), expiryTime: iso(p.at + p.pkg.durationMinutes * MIN) })),
      ...demoHistory.map((h, i): ReceiptItem => { const se = demoSessions[i]; return { ...h, durationMinutes: i === 0 ? 1440 : 120, sessionStatus: se?.status ?? null, startTime: se?.startTime ?? null, expiryTime: se?.expiryTime ?? null }; })];
    const paid = items.filter((i) => i.status === "paid");
    return delay<ReceiptsResponse>({ summary: { totalSpentKsh: paid.reduce((n, i) => n + i.mpesaAmount, 0), packagesPurchased: paid.length, pointsSpent: paid.reduce((n, i) => n + i.pointsUsed, 0), mostRecent: paid[0] ?? null }, items });
  }
  if (path.startsWith("/admin/sessions")) {
    needAdmin();
    const scope = new URL(path, "http://x").searchParams.get("scope") ?? "live";
    const rows: AdminSessionRow[] = [
      { sessionId: "m1", customerId: "c1", name: "Wanjiku", phone: "254712000001", packageName: "Hourly", clientMac: "AA-BB-CC-DD-EE-01", status: "active", startTime: iso(Date.now() - 50 * MIN), expiryTime: iso(Date.now() + 10 * MIN), remainingSeconds: 600, expiringSoon: true },
      { sessionId: "m2", customerId: "c2", name: null, phone: "254722000002", packageName: "Daily", clientMac: "AA-BB-CC-DD-EE-02", status: "active", startTime: iso(Date.now() - 3 * 3600_000), expiryTime: iso(Date.now() + 21 * 3600_000), remainingSeconds: 75600, expiringSoon: false },
      { sessionId: "m3", customerId: "c3", name: "Otieno", phone: "254733000003", packageName: "Standard", clientMac: "AA-BB-CC-DD-EE-03", status: "expired", startTime: iso(Date.now() - 5 * 3600_000), expiryTime: iso(Date.now() - 3 * 3600_000), remainingSeconds: 0, expiringSoon: false },
    ];
    const pick = rows.filter((r) => scope === "all" || (scope === "live" ? r.status === "active" : scope === "expiring" ? r.expiringSoon : r.status === "expired"));
    return delay<AdminSessionsResponse>({ serverTime: iso(Date.now()), soonMinutes: 15, counts: { live: 2, expiring: 1, expired: 1 }, rows: pick });
  }
  if (path === "/account") { const u = needCustomer(); return delay({ profile: u, rewards: rewardsSummary(), purchases: [...purchases.map((p): PurchaseHistoryItem => ({ purchaseId: p.id, packageName: p.pkg.name, price: p.pkg.price, pointsUsed: p.pointsUsed, mpesaAmount: p.mpesa, status: "paid", paymentStatus: p.mpesa ? "successful" : "not_required", receipt: p.receipt, createdAt: iso(p.at) })), ...demoHistory], sessions: demoSessions }); }
  if (path === "/notifications" && method === "GET") { needCustomer(); return delay(notifications); }
  if (path === "/notifications/read") { notifications = notifications.map((n) => ({ ...n, read: true })); return delay({}); }
  if (path === "/sessions/reconnect") { needCustomer(); return delay({ reconnected: true, purchaseId: "d1" }); }

  if (path === "/payments/initiate") {
    const b = body as unknown as InitiatePaymentRequest;
    const pkg = packages.find((p) => p.id === b.packageId);
    if (!pkg) throw E(400, "PACKAGE_UNAVAILABLE", "That package is no longer available.");
    const price = effectivePrice(pkg, now);
    let used = 0, mpesa = price;
    if (b.pointsToUse > 0) {
      if (!signedIn) throw E(401, "AUTH_REQUIRED", "Sign in with your phone number to use Star Points.");
      const s = computeSplit(price, b.pointsToUse, points, { ...DEFAULT_REWARD_SETTINGS, ...rewardSettings });
      if (!s.ok) throw E(400, "POINTS_INVALID", "Those points can't be applied to this package.");
      used = s.split.pointsUsed; mpesa = s.split.mpesaAmount; points -= used; redeemed += used;
      ledger.unshift({ id: `l${ledger.length + 1}`, type: "redemption", points: -used, previousBalance: points + used, newBalance: points, description: "Points redeemed for internet", createdAt: iso(Date.now()) });
    }
    const id = `mock-${Date.now()}`;
    purchases.push({ id, pkg, at: Date.now(), pointsUsed: used, mpesa, customerId: signedIn?.id ?? null, receipt: `MOCK${Math.floor(Math.random() * 1e6)}` });
    return delay<InitiatePaymentResponse>({ purchaseId: id, price, pointsUsed: used, mpesaAmount: mpesa, stkSent: mpesa > 0 });
  }
  const pm = /^\/purchases\/(.+)$/.exec(path);
  if (pm) {
    const p = purchases.find((x) => x.id === pm[1]); if (!p) throw E(404, "NOT_FOUND", "Purchase not found");
    const connection = connectionOf(p), start = p.at + (p.mpesa === 0 ? 2500 : 8000);
    const gain = connection === "active" ? Math.floor(p.mpesa / rewardSettings.earnUnitKsh) : 0;
    return delay<PurchaseStatusResponse>({ purchaseId: p.id, packageName: p.pkg.name, payment: p.mpesa === 0 ? "not_required" : connection === "waiting_payment" ? "initiated" : "successful", session: connection === "active" ? "active" : "activating", connection, startTime: connection === "active" ? iso(start) : null, expiryTime: connection === "active" ? iso(start + p.pkg.durationMinutes * MIN) : null, pointsEarned: gain, pointsBalance: signedIn ? points : null });
  }

  // ---- admin ----
  if (path === "/admin/login") { if (body?.["email"] === "admin@example.com" && body["password"] === "admin123") { adminIn = true; return delay({ id: "a1", email: "admin@example.com", name: "Admin" }); } throw E(401, "BAD_LOGIN", "Incorrect email or password."); }
  if (path === "/admin/logout") { adminIn = false; return delay({}); }
  if (path === "/admin/me") { needAdmin(); return delay({ id: "a1", email: "admin@example.com", name: "Admin" }); }
  needAdmin();
  if (path === "/admin/overview") return delay(overview());
  if (path === "/admin/packages" && method === "GET") return delay(packages);
  if (path === "/admin/packages" && method === "POST") { const i = body as unknown as AdminPackageInput; const p: InternetPackage = { ...i, id: `p${Date.now()}` }; packages = [...packages, p]; log("package.create", "package", p.id, i.name); return delay(p); }
  const pk = /^\/admin\/packages\/(.+)$/.exec(path);
  if (pk) {
    const id = pk[1] ?? "";
    if (method === "PUT") { const i = body as unknown as AdminPackageInput; packages = packages.map((p) => (p.id === id ? { ...i, id } : p)); log("package.update", "package", id); return delay(packages.find((p) => p.id === id)); }
    if (method === "DELETE") { const used = purchases.some((p) => p.pkg.id === id); if (used) packages = packages.map((p) => (p.id === id ? { ...p, isActive: false } : p)); else packages = packages.filter((p) => p.id !== id); log("package.delete", "package", id); return delay({ deleted: !used, deactivated: used }); }
  }
  if (path === "/admin/customers") { const s = (q(rawPath).get("q") ?? "").toLowerCase(); return delay(customers.filter((c) => !s || c.phone.includes(s) || (c.name ?? "").toLowerCase().includes(s))); }
  const cd = /^\/admin\/customers\/([^/]+)$/.exec(path);
  if (cd) {
    const c = customers.find((x) => x.id === cd[1]); if (!c) throw E(404, "NOT_FOUND", "Customer not found");
    return delay<AdminCustomerDetail>({ profile: { id: c.id, name: c.name, phone: c.phone, status: c.status, createdAt: c.createdAt }, points: c.points, lifetimeEarned: c.points + 200, lifetimeRedeemed: 200, totalSpent: c.totalSpent, purchases: demoHistory, sessions: demoSessions, pointsHistory: ledger });
  }
  const adj = /^\/admin\/customers\/([^/]+)\/adjust-points$/.exec(path);
  if (adj) { const c = customers.find((x) => x.id === adj[1]); if (!c) throw E(404, "NOT_FOUND", "Customer not found"); const n = Number(body?.["points"]); if (c.points + n < 0) throw E(400, "INSUFFICIENT", "That would make the balance negative."); c.points += n; log("points.adjust", "customer", c.id, `${n}: ${String(body?.["reason"])}`); return delay({ newBalance: c.points }); }
  const sd = /^\/admin\/sessions\/([^/]+)\/(disconnect|extend)$/.exec(path);
  if (sd) { const s = demoSessions.find((x) => x.sessionId === sd[1]); if (!s) throw E(404, "NOT_FOUND", "Session not found"); if (sd[2] === "disconnect") { s.status = "expired"; log("session.disconnect", "session", s.sessionId); return delay({}); } const exp = new Date((s.expiryTime ? new Date(s.expiryTime).getTime() : Date.now()) + Number(body?.["minutes"]) * MIN).toISOString(); s.expiryTime = exp; log("session.extend", "session", s.sessionId, `${String(body?.["minutes"])} min`); return delay({ expiryTime: exp }); }
  if (path === "/admin/devices/block") { blocked.push({ mac: String(body?.["mac"]), reason: String(body?.["reason"] ?? ""), createdAt: iso(Date.now()) }); log("device.block", "device", String(body?.["mac"])); return delay({}); }
  if (path === "/admin/devices/blocked") return delay(blocked);
  const ub = /^\/admin\/devices\/(.+)$/.exec(path);
  if (ub && method === "DELETE") { const i = blocked.findIndex((b) => b.mac === decodeURIComponent(ub[1] ?? "")); if (i >= 0) blocked.splice(i, 1); return delay({}); }
  if (path === "/admin/transactions") {
    const sp = q(rawPath);
    const rows: AdminTransactionRow[] = [
      { purchaseId: "t1", date: iso(Date.now() - 2 * 3600_000), phone: "254712345678", packageName: "Daily", price: 50, method: "mpesa", receipt: "SLK1A2B3C", pointsUsed: 0, mpesaAmount: 50, status: "successful" },
      { purchaseId: "t2", date: iso(Date.now() - 5 * 3600_000), phone: "254722000111", packageName: "Standard", price: 20, method: "split", receipt: "SLK4D5E6F", pointsUsed: 10, mpesaAmount: 10, status: "successful" },
      { purchaseId: "t3", date: iso(Date.now() - DAY), phone: "254733555222", packageName: "Quick Access", price: 10, method: "mpesa", receipt: null, pointsUsed: 0, mpesaAmount: 10, status: "failed" },
      { purchaseId: "t4", date: iso(Date.now() - 2 * DAY), phone: "254712345678", packageName: "Weekly", price: 250, method: "points", receipt: null, pointsUsed: 250, mpesaAmount: 0, status: "points_paid" },
    ];
    return delay(rows.filter((r) => (!sp.get("status") || r.status === sp.get("status")) && (!sp.get("method") || r.method === sp.get("method")) && (!sp.get("phone") || (r.phone ?? "").includes(sp.get("phone") ?? ""))));
  }
  if (path === "/admin/network") return delay<NetworkOverview>({ controller: { configured: false, status: "not_configured", message: "Mock mode: no Omada controller is connected.", adapter: "none" }, sites: [{ id: "site1", name: "Default" }], accessPoints: [{ mac: "11-22-33-44-55-66", name: "AP-Shop", model: "EAP610" }], clients: [{ mac: "AA-BB-CC-DD-EE-01", authorized: true, ip: "10.0.0.21", ssid: "STARLINK MTAANI" }], failedAuthorizations: [], health: { activeSessions: 12, stuckActivating: 0, failedSessions: 0 } });
  if (path === "/admin/rewards" && method === "GET") { const o = overview(); return delay<RewardsOverview>({ settings: rewardSettings, inCirculation: 3210, outstandingValueKsh: 3210 * rewardSettings.redeemValueKsh, totalEarned: o.pointsEarned, totalRedeemed: o.pointsRedeemed, byDay: o.pointsByDay, ranking: customers.map((c) => ({ customerId: c.id, phone: c.phone, points: c.points, lifetimeEarned: c.points + 200 })), promotions }); }
  if (path === "/admin/rewards/settings") { rewardSettings = body as unknown as RewardAdminSettings; log("rewards.settings", "settings", "rewards"); return delay(rewardSettings); }
  if (path === "/admin/rewards/bonus") { const c = customers.find((x) => x.id === body?.["customerId"]); if (!c) throw E(404, "NOT_FOUND", "Customer not found"); c.points += Number(body?.["points"]); log("points.bonus", "customer", c.id, String(body?.["reason"])); return delay({ newBalance: c.points }); }
  if (path === "/admin/rewards/promotions" && method === "POST") { const p: Promotion = { ...(body as unknown as PromotionInput), id: `pr${Date.now()}` }; promotions = [...promotions, p]; return delay(p); }
  const pr = /^\/admin\/rewards\/promotions\/(.+)$/.exec(path);
  if (pr && method === "PUT") { const id = pr[1] ?? ""; promotions = promotions.map((p) => (p.id === id ? { ...(body as unknown as PromotionInput), id } : p)); return delay(promotions.find((p) => p.id === id)); }
  if (path === "/admin/settings" && method === "GET") return delay<AdminSettings>({ ...settings, integrations: { mpesa: { configured: false, env: "sandbox" }, omada: { configured: false, adapter: "none" }, sms: { configured: false } } });
  if (path === "/admin/settings" && method === "PUT") { settings = body as unknown as AdminSettingsInput; log("settings.update", "settings", "business"); return delay<AdminSettings>({ ...settings, integrations: { mpesa: { configured: false, env: "sandbox" }, omada: { configured: false, adapter: "none" }, sms: { configured: false } } }); }
  if (path === "/admin/audit") return delay(audit);
  throw E(404, "NOT_FOUND", `mock: no route ${method} ${path}`);
}
