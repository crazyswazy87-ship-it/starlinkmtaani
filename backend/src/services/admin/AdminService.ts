import { type AdminCustomerDetail, type AdminSessionRow, type AdminSessionsResponse, type ReceiptItem, type ReceiptsResponse, type SessionScope, type AdminCustomerRow, type AdminPackageInput, type AdminSettings, type AdminSettingsInput, type AdminTransactionRow,
  type AuditEntry, type BlockedDevice, type DayAmount, type DayPoints, type InternetPackage, type NetworkOverview, type OverviewStats, type PaymentStatus, type Promotion,
  type PromotionInput, type RewardAdminSettings, type RewardsOverview } from "@starlink/shared";
import type { Db, PurchaseRecord, SessionRecord } from "../../db/types.ts";
import type { OmadaPort } from "../omada/OmadaPort.ts";
import type { RewardsService } from "../rewards/RewardsService.ts";
import type { SessionService } from "../sessions/SessionService.ts";
import { ServiceError } from "../errors.ts";
import { verifyPassword } from "../auth/crypto.ts";

export interface AdminDeps {
  db: Db; rewards: RewardsService; sessions: SessionService; omada: OmadaPort; now: () => Date; newId: () => string;
  integrations: { mpesa: { configured: boolean; env: string }; sms: { configured: boolean } };
}
const DAY = 86_400_000, EAT = 3 * 3_600_000;
export const nairobiDay = (t: number): string => new Date(t + EAT).toISOString().slice(0, 10);
const FAILED: PaymentStatus[] = ["failed", "cancelled", "expired"];

export class AdminService {
  constructor(private readonly d: AdminDeps) {}

  private async audit(actorId: string, action: string, entityType: string, entityId: string, details: string | null = null): Promise<void> {
    await this.d.db.addAudit({ id: this.d.newId(), actorId, action, entityType, entityId, details: details?.slice(0, 500) ?? null, timestamp: this.d.now().toISOString() });
  }

  // ---------- auth ----------
  async login(email: string, password: string): Promise<{ id: string; email: string; name: string | null }> {
    const u = await this.d.db.getAdminByEmail(email.trim().toLowerCase());
    const ok = await verifyPassword(password, u?.passwordHash ?? null); // runs even for unknown emails
    if (!u || !ok || u.accountStatus !== "active") throw new ServiceError(401, "BAD_LOGIN", "Incorrect email or password.");
    await this.audit(u.id, "admin.login", "user", u.id);
    return { id: u.id, email: u.email ?? email, name: u.name };
  }
  async profile(adminId: string): Promise<{ id: string; email: string; name: string | null }> {
    const u = await this.d.db.getUser(adminId);
    if (!u || u.role !== "admin" || u.accountStatus !== "active") throw new ServiceError(401, "UNAUTHORIZED", "Sign in again.");
    return { id: u.id, email: u.email ?? "", name: u.name };
  }

  // ---------- overview ----------
  async overview(): Promise<OverviewStats> {
    const { db } = this.d; const now = this.d.now().getTime();
    const [paid, sessions, customers, rewards, settings, ledger] = await Promise.all([
      db.listPaymentsByStatus("successful"), db.listSessions({}), db.listCustomers(null), db.listAllRewards(), db.getRewardSettings(),
      db.listLedger({ from: new Date(now - 14 * DAY).toISOString() }),
    ]);
    const failedCount = (await Promise.all(FAILED.map((s) => db.listPaymentsByStatus(s)))).reduce((n, l) => n + l.length, 0);
    const today = nairobiDay(now);
    const days = Array.from({ length: 14 }, (_, i) => nairobiDay(now - (13 - i) * DAY));
    const byDay = new Map<string, number>(days.map((d) => [d, 0]));
    let total = 0, todayAmt = 0, week = 0, month = 0;
    for (const p of paid) {
      const t = new Date(p.verifiedAt ?? p.createdAt).getTime(); const dKey = nairobiDay(t);
      total += p.amount; if (dKey === today) todayAmt += p.amount; if (now - t < 7 * DAY) week += p.amount; if (now - t < 30 * DAY) month += p.amount;
      if (byDay.has(dKey)) byDay.set(dKey, (byDay.get(dKey) ?? 0) + p.amount);
    }
    const pts = new Map<string, DayPoints>(days.map((d) => [d, { date: d, earned: 0, redeemed: 0 }]));
    for (const l of ledger) {
      const row = pts.get(nairobiDay(new Date(l.createdAt).getTime())); if (!row) continue;
      if (l.type === "purchase_reward" || l.type === "promotional_bonus") row.earned += l.points; else if (l.type === "redemption") row.redeemed += -l.points;
    }
    const outstanding = rewards.reduce((n, r) => n + r.available, 0);
    return {
      revenue: { total, today: todayAmt, week, month },
      activeClients: sessions.filter((s) => s.status === "active" && s.expiryTime && new Date(s.expiryTime).getTime() > now).length,
      totalCustomers: customers.length, totalSessions: sessions.length, successfulTransactions: paid.length, failedTransactions: failedCount,
      expiredSessions: sessions.filter((s) => s.status === "expired" || s.status === "disconnected").length,
      pointsEarned: rewards.reduce((n, r) => n + r.lifetimeEarned, 0), pointsRedeemed: rewards.reduce((n, r) => n + r.lifetimeRedeemed, 0),
      outstandingPoints: outstanding, outstandingValueKsh: outstanding * settings.redeemValueKsh,
      revenueByDay: days.map((d): DayAmount => ({ date: d, amount: byDay.get(d) ?? 0 })), pointsByDay: days.map((d) => pts.get(d) as DayPoints),
    };
  }

  // ---------- packages ----------
  private validatePackage(i: AdminPackageInput): void {
    const bad = (m: string): never => { throw new ServiceError(400, "VALIDATION", m); };
    const posInt = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 1;
    if (!i.name.trim() || i.name.length > 80) bad("Name is required (max 80 characters)");
    if (!posInt(i.price)) bad("Price must be a whole number of shillings, at least 1");
    if (!posInt(i.durationMinutes)) bad("Duration must be a whole number of minutes, at least 1");
    for (const [k, v] of [["data limit", i.dataLimitMB], ["download speed", i.downloadSpeedMbps], ["upload speed", i.uploadSpeedMbps]] as const) if (v !== null && !posInt(v)) bad(`Invalid ${k}`);
    if (!Number.isSafeInteger(i.displayOrder)) bad("Display order must be a whole number");
    if (i.promoPriceKsh !== null && (!Number.isSafeInteger(i.promoPriceKsh) || i.promoPriceKsh < 0 || i.promoPriceKsh >= i.price)) bad("Promo price must be lower than the price");
  }
  listPackages(): Promise<InternetPackage[]> { return this.d.db.listAllPackages(); }
  async createPackage(actor: string, i: AdminPackageInput): Promise<InternetPackage> {
    this.validatePackage(i); const p: InternetPackage = { ...i, id: this.d.newId(), name: i.name.trim() };
    await this.d.db.createPackage(p); await this.audit(actor, "package.create", "package", p.id, p.name); return p;
  }
  async updatePackage(actor: string, id: string, i: AdminPackageInput): Promise<InternetPackage> {
    this.validatePackage(i); if (!(await this.d.db.getPackage(id))) throw new ServiceError(404, "NOT_FOUND", "Package not found");
    const { ...patch } = { ...i, name: i.name.trim() }; await this.d.db.updatePackage(id, patch); await this.audit(actor, "package.update", "package", id, patch.name);
    return { ...patch, id };
  }
  async deletePackage(actor: string, id: string): Promise<{ deleted: boolean; deactivated: boolean }> {
    if (!(await this.d.db.getPackage(id))) throw new ServiceError(404, "NOT_FOUND", "Package not found");
    const used = (await this.d.db.listPurchases({ packageId: id })).length > 0;
    if (used) { await this.d.db.updatePackage(id, { isActive: false }); await this.audit(actor, "package.deactivate", "package", id); return { deleted: false, deactivated: true }; }
    await this.d.db.deletePackage(id); await this.audit(actor, "package.delete", "package", id); return { deleted: true, deactivated: false };
  }

  // ---------- customers ----------
  async customers(q: string | null): Promise<AdminCustomerRow[]> {
    const { db } = this.d; const now = this.d.now().getTime();
    const [users, rewards, purchases, sessions] = await Promise.all([db.listCustomers(q), db.listAllRewards(), db.listPurchases({}), db.listSessions({})]);
    const rw = new Map(rewards.map((r) => [r.customerId, r]));
    return users.map((u): AdminCustomerRow => ({
      id: u.id, name: u.name, phone: u.phone ?? "", points: rw.get(u.id)?.available ?? 0,
      totalSpent: purchases.filter((p) => p.customerId === u.id && p.status === "paid").reduce((n, p) => n + p.mpesaAmount, 0),
      activeSessions: sessions.filter((s) => s.customerId === u.id && s.status === "active" && s.expiryTime && new Date(s.expiryTime).getTime() > now).length,
      status: u.accountStatus, createdAt: u.createdAt,
    })).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async customerDetail(id: string): Promise<AdminCustomerDetail> {
    const { db } = this.d; const u = await db.getUser(id);
    if (!u || u.role !== "customer") throw new ServiceError(404, "NOT_FOUND", "Customer not found");
    const [r, purchases, sessions, ledger] = await Promise.all([db.getRewards(id), db.listPurchases({ customerId: id }), db.listSessions({ customerId: id }), db.listLedger({ customerId: id, limit: 100 })]);
    return {
      profile: { id: u.id, name: u.name, phone: u.phone ?? "", status: u.accountStatus, createdAt: u.createdAt },
      points: r?.available ?? 0, lifetimeEarned: r?.lifetimeEarned ?? 0, lifetimeRedeemed: r?.lifetimeRedeemed ?? 0,
      totalSpent: purchases.filter((p) => p.status === "paid").reduce((n, p) => n + p.mpesaAmount, 0),
      purchases: await this.historyItems(purchases),
      sessions: await this.sessionItems(sessions),
      pointsHistory: ledger.map((l) => ({ id: l.id, type: l.type, points: l.points, previousBalance: l.previousBalance, newBalance: l.newBalance, description: l.description, createdAt: l.createdAt })),
    };
  }
  /** Shared with the customer-facing account endpoint. */
  async historyItems(purchases: PurchaseRecord[]) {
    return Promise.all(purchases.map(async (p) => {
      const pay = p.paymentId ? await this.d.db.getPayment(p.paymentId) : null;
      return { purchaseId: p.id, packageName: p.packageName, price: p.price, pointsUsed: p.pointsUsed, mpesaAmount: p.mpesaAmount, status: p.status, paymentStatus: (pay ? pay.status : "not_required") as PaymentStatus | "not_required", receipt: pay?.mpesaReceiptNumber ?? null, createdAt: p.createdAt };
    }));
  }
  async sessionItems(sessions: SessionRecord[]) {
    const names = new Map<string, string>();
    for (const s of sessions) if (!names.has(s.packageId)) names.set(s.packageId, (await this.d.db.getPackage(s.packageId))?.name ?? "Package");
    return sessions.sort((a, b) => (b.startTime ?? "").localeCompare(a.startTime ?? "")).map((s) => ({ sessionId: s.id, purchaseId: s.purchaseId, packageName: names.get(s.packageId) ?? "Package", status: s.status, startTime: s.startTime, expiryTime: s.expiryTime, clientMac: s.clientMac }));
  }

  async adjustPoints(actor: string, customerId: string, points: number, reason: string): Promise<{ newBalance: number }> {
    if (!Number.isSafeInteger(points) || points === 0 || Math.abs(points) > 1_000_000) throw new ServiceError(400, "VALIDATION", "Points must be a non-zero whole number");
    if (reason.trim().length < 5) throw new ServiceError(400, "VALIDATION", "A reason of at least 5 characters is required");
    const u = await this.d.db.getUser(customerId); if (!u || u.role !== "customer") throw new ServiceError(404, "NOT_FOUND", "Customer not found");
    const out = await this.d.rewards.adminAdjust(customerId, points, reason.trim(), this.d.newId());
    if (out === "insufficient") throw new ServiceError(400, "INSUFFICIENT", "That would make the balance negative.");
    await this.audit(actor, "points.adjust", "customer", customerId, `${points}: ${reason.trim()}`);
    return { newBalance: await this.d.rewards.balance(customerId) };
  }
  async awardBonus(actor: string, customerId: string, points: number, reason: string): Promise<{ newBalance: number }> {
    if (!Number.isSafeInteger(points) || points < 1 || points > 1_000_000) throw new ServiceError(400, "VALIDATION", "Points must be a whole number of at least 1");
    if (reason.trim().length < 5) throw new ServiceError(400, "VALIDATION", "A reason of at least 5 characters is required");
    const u = await this.d.db.getUser(customerId); if (!u || u.role !== "customer") throw new ServiceError(404, "NOT_FOUND", "Customer not found");
    await this.d.rewards.adminBonus(customerId, points, reason.trim(), this.d.newId());
    await this.audit(actor, "points.bonus", "customer", customerId, `${points}: ${reason.trim()}`);
    return { newBalance: await this.d.rewards.balance(customerId) };
  }

  // ---------- sessions / devices ----------
  async disconnectSession(actor: string, id: string): Promise<void> {
    const r = await this.d.sessions.adminDisconnect(id);
    if (!r.ok) throw new ServiceError(r.code === "NOT_FOUND" ? 404 : 409, r.code, r.message);
    await this.audit(actor, "session.disconnect", "session", id);
  }
  async extendSession(actor: string, id: string, minutes: number): Promise<{ expiryTime: string }> {
    const r = await this.d.sessions.extend(id, minutes);
    if (!r.ok) throw new ServiceError(r.code === "BAD_MINUTES" ? 400 : 409, r.code, r.message);
    await this.audit(actor, "session.extend", "session", id, `${minutes} min`);
    return { expiryTime: r.expiryTime as string };
  }
  async retrySession(actor: string, id: string): Promise<void> {
    const r = await this.d.sessions.retryFailed(id); if (!r.ok) throw new ServiceError(409, r.code, r.message);
    await this.audit(actor, "session.retry", "session", id);
  }
  async blockDevice(actor: string, mac: string, reason: string): Promise<void> {
    const m = mac.replace(/[^0-9a-fA-F]/g, "").toUpperCase(); if (m.length !== 12) throw new ServiceError(400, "VALIDATION", "Invalid MAC address");
    const norm = m.match(/.{2}/g)!.join("-");
    await this.d.db.blockDevice({ mac: norm, reason: reason.slice(0, 200), createdAt: this.d.now().toISOString() });
    // Cut off any live session on that device immediately.
    for (const s of await this.d.db.listSessions({ statuses: ["active"] })) if (s.clientMac === norm) await this.d.sessions.adminDisconnect(s.id);
    await this.audit(actor, "device.block", "device", norm, reason);
  }
  async unblockDevice(actor: string, mac: string): Promise<void> { await this.d.db.unblockDevice(mac.toUpperCase()); await this.audit(actor, "device.unblock", "device", mac); }
  blockedDevices(): Promise<BlockedDevice[]> { return this.d.db.listBlockedDevices(); }

  // ---------- transactions ----------
  async transactions(f: { from?: string; to?: string; status?: string; packageId?: string; phone?: string; method?: string }): Promise<AdminTransactionRow[]> {
    const filter: { from?: string; to?: string; packageId?: string; phone?: string } = {};
    if (f.from) filter.from = f.from; if (f.to) filter.to = f.to; if (f.packageId) filter.packageId = f.packageId; if (f.phone) filter.phone = f.phone;
    const purchases = (await this.d.db.listPurchases(filter)).slice(0, 500);
    const rows = await Promise.all(purchases.map(async (p): Promise<AdminTransactionRow> => {
      const pay = p.paymentId ? await this.d.db.getPayment(p.paymentId) : null;
      return {
        purchaseId: p.id, date: p.createdAt, phone: p.phone, packageName: p.packageName, price: p.price,
        method: p.mpesaAmount === 0 ? "points" : p.pointsUsed > 0 ? "split" : "mpesa", receipt: pay?.mpesaReceiptNumber ?? null, pointsUsed: p.pointsUsed, mpesaAmount: p.mpesaAmount,
        status: pay ? pay.status : p.status === "paid" ? "points_paid" : p.status === "failed" ? "failed" : "awaiting_payment",
      };
    }));
    return rows.filter((r) => (!f.status || r.status === f.status) && (!f.method || r.method === f.method));
  }

  // ---------- customer receipts ----------
  /** Receipt history for ONE customer, built from the existing purchase, payment and session records. */
  async receipts(customerId: string): Promise<ReceiptsResponse> {
    const [purchases, sessions] = await Promise.all([this.d.db.listPurchases({ customerId }), this.d.db.listSessions({ customerId })]);
    const byPurchase = new Map(sessions.map((x) => [x.purchaseId, x]));
    const base = await this.historyItems(purchases.slice(0, 200));
    const items: ReceiptItem[] = base.map((b, i) => {
      const se = byPurchase.get(b.purchaseId) ?? null;
      return { ...b, durationMinutes: purchases[i]?.durationMinutes ?? 0, sessionStatus: se?.status ?? null, startTime: se?.startTime ?? null, expiryTime: se?.expiryTime ?? null };
    });
    const paid = purchases.filter((p) => p.status === "paid");
    return {
      summary: { totalSpentKsh: paid.reduce((n, p) => n + p.mpesaAmount, 0), packagesPurchased: paid.length, pointsSpent: paid.reduce((n, p) => n + p.pointsUsed, 0), mostRecent: items.find((i) => i.status === "paid") ?? null },
      items,
    };
  }

  // ---------- live sessions board ----------
  async sessionsBoard(scope: SessionScope, soonMinutes: number): Promise<AdminSessionsResponse> {
    const now = this.d.now(); const t = now.getTime(); const soonMs = soonMinutes * 60_000;
    const all = await this.d.db.listSessions({});
    const isLive = (x: SessionRecord) => x.status === "active" || x.status === "expiring";
    const isSoon = (x: SessionRecord) => x.status === "active" && !!x.expiryTime && new Date(x.expiryTime).getTime() - t <= soonMs;
    const isEnded = (x: SessionRecord) => x.status === "expired" || x.status === "disconnected";
    const counts = { live: all.filter(isLive).length, expiring: all.filter(isSoon).length, expired: all.filter(isEnded).length };
    const pick = all.filter((x) => scope === "all" || (scope === "live" ? isLive(x) : scope === "expiring" ? isSoon(x) : isEnded(x)));
    const sorted = pick.sort((a, b) => (scope === "expired" ? (b.expiryTime ?? "").localeCompare(a.expiryTime ?? "") : (a.expiryTime ?? "9").localeCompare(b.expiryTime ?? "9"))).slice(0, 300);
    const users = new Map<string, { name: string | null; phone: string | null }>(); const pkgs = new Map<string, string>();
    for (const x of sorted) {
      if (x.customerId && !users.has(x.customerId)) { const u = await this.d.db.getUser(x.customerId); users.set(x.customerId, { name: u?.name ?? null, phone: u?.phone ?? null }); }
      if (!pkgs.has(x.packageId)) pkgs.set(x.packageId, (await this.d.db.getPackage(x.packageId))?.name ?? "Package");
    }
    const rows: AdminSessionRow[] = sorted.map((x) => {
      const u = x.customerId ? users.get(x.customerId) : undefined;
      return { sessionId: x.id, customerId: x.customerId, name: u?.name ?? null, phone: u?.phone ?? x.phone, packageName: pkgs.get(x.packageId) ?? "Package", clientMac: x.clientMac, status: x.status, startTime: x.startTime, expiryTime: x.expiryTime,
        remainingSeconds: x.expiryTime ? Math.max(0, Math.floor((new Date(x.expiryTime).getTime() - t) / 1000)) : null, expiringSoon: isSoon(x) };
    });
    return { serverTime: now.toISOString(), soonMinutes, counts, rows };
  }

  // ---------- network ----------
  async network(): Promise<NetworkOverview> {
    const caps = this.d.omada.describe();
    const sessions = await this.d.db.listSessions({});
    const failed = sessions.filter((s) => s.status === "failed");
    const health = { activeSessions: sessions.filter((s) => s.status === "active").length, stuckActivating: sessions.filter((s) => s.status === "activating").length, failedSessions: failed.length };
    const failedAuthorizations = failed.map((s) => ({ sessionId: s.id, clientMac: s.clientMac, status: s.status, error: s.lastError, attempts: s.attempts, purchaseId: s.purchaseId }));
    if (!caps.configured) return { controller: { configured: false, status: "not_configured", message: "No verified Omada adapter is configured.", adapter: caps.adapter }, sites: [], accessPoints: [], clients: [], failedAuthorizations, health };
    const auth = await this.d.omada.authenticate();
    if (!auth.ok) return { controller: { configured: true, status: "unreachable", message: `${auth.code}: ${auth.message}`, adapter: caps.adapter }, sites: [], accessPoints: [], clients: [], failedAuthorizations, health };
    const [sites, aps, clients] = await Promise.all([this.d.omada.getSites(), this.d.omada.getAccessPoints(), this.d.omada.getClients()]);
    const note = [sites, aps, clients].some((r) => !r.ok) ? "Connected. Some inventory calls are not supported by this adapter." : "Connected.";
    return { controller: { configured: true, status: "connected", message: note, adapter: caps.adapter },
      sites: sites.ok ? sites.value : [], accessPoints: aps.ok ? aps.value : [], clients: clients.ok ? clients.value.map((c) => ({ mac: c.clientMac, authorized: c.authorized, ip: c.ip, ssid: c.ssidName })) : [], failedAuthorizations, health };
  }

  // ---------- rewards ----------
  private async rewardSettings(): Promise<RewardAdminSettings> {
    const [s, map] = await Promise.all([this.d.db.getRewardSettings(), this.d.db.getSettings()]);
    return { earnUnitKsh: s.earnUnitKsh, redeemValueKsh: s.redeemValueKsh, minRedemptionPoints: s.minRedemptionPoints, expiryDays: Number(map["rewards.expiryDays"] ?? "0") || 0, promotionsEnabled: map["rewards.promotionsEnabled"] === "true" };
  }
  async rewardsOverview(): Promise<RewardsOverview> {
    const [settings, all, promos, ov] = await Promise.all([this.rewardSettings(), this.d.db.listAllRewards(), this.d.db.listPromotions(), this.overview()]);
    const top = [...all].sort((a, b) => b.available - a.available).slice(0, 10);
    const ranking = await Promise.all(top.map(async (r) => ({ customerId: r.customerId, phone: (await this.d.db.getUser(r.customerId))?.phone ?? "", points: r.available, lifetimeEarned: r.lifetimeEarned })));
    const circulation = all.reduce((n, r) => n + r.available, 0);
    return { settings, inCirculation: circulation, outstandingValueKsh: circulation * settings.redeemValueKsh, totalEarned: ov.pointsEarned, totalRedeemed: ov.pointsRedeemed, byDay: ov.pointsByDay, ranking, promotions: promos };
  }
  async saveRewardSettings(actor: string, i: RewardAdminSettings): Promise<RewardAdminSettings> {
    const pos = (n: number) => Number.isSafeInteger(n) && n >= 1;
    if (!pos(i.earnUnitKsh) || !pos(i.redeemValueKsh) || !pos(i.minRedemptionPoints)) throw new ServiceError(400, "VALIDATION", "Rates and minimum must be whole numbers of at least 1");
    if (!Number.isSafeInteger(i.expiryDays) || i.expiryDays < 0) throw new ServiceError(400, "VALIDATION", "Expiry days must be 0 or more");
    await this.d.db.setSettings({ "rewards.earnUnitKsh": String(i.earnUnitKsh), "rewards.redeemValueKsh": String(i.redeemValueKsh), "rewards.minRedemptionPoints": String(i.minRedemptionPoints), "rewards.expiryDays": String(i.expiryDays), "rewards.promotionsEnabled": String(i.promotionsEnabled) });
    await this.audit(actor, "rewards.settings", "settings", "rewards", JSON.stringify(i)); return i;
  }
  async savePromotion(actor: string, id: string | null, i: PromotionInput): Promise<Promotion> {
    if (!i.name.trim()) throw new ServiceError(400, "VALIDATION", "Name required");
    if (i.kind === "bonus_points" && (!Number.isSafeInteger(i.bonusPoints) || i.bonusPoints < 1)) throw new ServiceError(400, "VALIDATION", "Bonus points must be a whole number of at least 1");
    if (i.kind === "multiplier" && (!Number.isSafeInteger(i.multiplierPercent) || i.multiplierPercent < 101 || i.multiplierPercent > 1000)) throw new ServiceError(400, "VALIDATION", "Multiplier must be between 101 and 1000 percent");
    const p: Promotion = { ...i, name: i.name.trim(), id: id ?? this.d.newId() };
    await this.d.db.savePromotion(p); await this.audit(actor, id ? "promotion.update" : "promotion.create", "promotion", p.id, p.name); return p;
  }

  // ---------- settings / audit ----------
  async settings(): Promise<AdminSettings> {
    const m = await this.d.db.getSettings(); const caps = this.d.omada.describe();
    return {
      businessName: m["business.name"] ?? "STARLINK MTAANI", tagline: m["business.tagline"] ?? "Your Wi-Fi. Your Time. Your Connection.", supportContact: m["business.supportContact"] ?? "", supportPhone: m["business.supportPhone"] ?? "",
      sessionExpiryRetrySeconds: Number(m["sessions.expiryRetryAfterSeconds"] ?? "30") || 30, smsEnabled: m["notifications.smsEnabled"] === "true",
      integrations: { mpesa: this.d.integrations.mpesa, omada: { configured: caps.configured, adapter: caps.adapter }, sms: this.d.integrations.sms },
    };
  }
  async saveSettings(actor: string, i: AdminSettingsInput): Promise<AdminSettings> {
    if (!i.businessName.trim() || i.businessName.length > 80) throw new ServiceError(400, "VALIDATION", "Business name is required");
    if (!Number.isSafeInteger(i.sessionExpiryRetrySeconds) || i.sessionExpiryRetrySeconds < 5) throw new ServiceError(400, "VALIDATION", "Retry delay must be at least 5 seconds");
    await this.d.db.setSettings({ "business.name": i.businessName.trim(), "business.tagline": i.tagline.slice(0, 120), "business.supportContact": i.supportContact.slice(0, 120), "business.supportPhone": i.supportPhone.slice(0, 40), "sessions.expiryRetryAfterSeconds": String(i.sessionExpiryRetrySeconds), "notifications.smsEnabled": String(i.smsEnabled) });
    await this.audit(actor, "settings.update", "settings", "business"); return this.settings();
  }
  async auditLog(): Promise<AuditEntry[]> { return this.d.db.listAudit(200); }
}

