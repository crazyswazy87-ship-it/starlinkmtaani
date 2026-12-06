import type { BlockedDevice, InternetPackage, PaymentStatus, Promotion, RewardSettings, SessionStatus } from "@starlink/shared";
import { DEFAULT_REWARD_SETTINGS } from "@starlink/shared";
import type { Db, LedgerEntryInput, LedgerResult, PaymentRecord, PurchaseRecord, RewardsRecord, SessionRecord, Patch, UserRecord, OtpRecord, NotificationRecord, AuditRecord, LedgerRow, PurchaseFilter, SessionFilter, LedgerFilter } from "../db/types.ts";
import type { PortalClientContext } from "../services/omada/OmadaPort.ts";

const tick = async (): Promise<void> => { await Promise.resolve(); await Promise.resolve(); }; // force interleaving so races are real

/** Test double honoring the atomicity contract of Db. Not for production. */
export class MemoryDb implements Db {
  packages = new Map<string, InternetPackage>();
  contexts = new Map<string, PortalClientContext>();
  rewards = new Map<string, RewardsRecord>();
  ledger: Array<LedgerEntryInput & { previousBalance: number; newBalance: number; createdAt: string; id: string }> = [];
  /** Test clock; defaults to real time. */
  clock: () => Date = () => new Date();
  purchases = new Map<string, PurchaseRecord>();
  payments = new Map<string, PaymentRecord>();
  sessions = new Map<string, SessionRecord>();
  settings: RewardSettings = { ...DEFAULT_REWARD_SETTINGS };

  async getPackage(id: string) { await tick(); return this.packages.get(id) ?? null; }
  async getRewardSettings() { return this.settings; }
  async getContext(id: string) { return this.contexts.get(id) ?? null; }
  async createContext(id: string, ctx: PortalClientContext, _expiresAt: string) { this.contexts.set(id, ctx); }
  async listActivePackages() { return [...this.packages.values()].filter((p) => p.isActive).sort((a, b) => a.displayOrder - b.displayOrder || a.price - b.price); }
  async listPaymentsByStatus(st: PaymentStatus) { return [...this.payments.values()].filter((p) => p.status === st).map((p) => ({ ...p })); }
  async getRewards(c: string) { await tick(); const r = this.rewards.get(c); return r ? { ...r } : null; }

  async applyLedger(e: LedgerEntryInput, expectedVersion: number): Promise<LedgerResult> {
    await tick();
    if (this.ledger.some((l) => l.referenceId === e.referenceId)) return { ok: false, reason: "DUPLICATE" };
    const cur = this.rewards.get(e.customerId) ?? { customerId: e.customerId, available: 0, lifetimeEarned: 0, lifetimeRedeemed: 0, version: 0 };
    if (cur.version !== expectedVersion) return { ok: false, reason: "VERSION_CONFLICT" };
    const next = cur.available + e.points;
    if (next < 0) return { ok: false, reason: "INSUFFICIENT" };
    this.ledger.push({ ...e, previousBalance: cur.available, newBalance: next, createdAt: this.clock().toISOString(), id: `led${this.ledger.length + 1}` });
    this.rewards.set(e.customerId, {
      ...cur, available: next, version: cur.version + 1,
      lifetimeEarned: cur.lifetimeEarned + (e.type === "purchase_reward" || e.type === "promotional_bonus" ? e.points : 0),
      lifetimeRedeemed: cur.lifetimeRedeemed + (e.type === "redemption" ? -e.points : 0),
    });
    return { ok: true, previousBalance: cur.available, newBalance: next };
  }

  async createPurchase(p: PurchaseRecord) { this.purchases.set(p.id, { ...p }); }
  async getPurchase(id: string) { const p = this.purchases.get(id); return p ? { ...p } : null; }
  async updatePurchase(id: string, patch: Patch<PurchaseRecord>) { const p = this.purchases.get(id); if (p) this.purchases.set(id, { ...p, ...patch }); }

  async createPayment(p: PaymentRecord) { this.payments.set(p.id, { ...p }); }
  async getPayment(id: string) { const p = this.payments.get(id); return p ? { ...p } : null; }
  async getPaymentByCheckoutId(c: string) { for (const p of this.payments.values()) if (p.checkoutRequestId === c) return { ...p }; return null; }
  async casPayment(id: string, pred: (p: PaymentRecord) => boolean, patch: Patch<PaymentRecord>) {
    await tick();
    const p = this.payments.get(id);
    if (!p || !pred(p)) return null;
    const n = { ...p, ...patch }; this.payments.set(id, n); return { ...n };
  }

  async createSessionIfAbsent(s: SessionRecord) {
    for (const x of this.sessions.values()) if (x.purchaseId === s.purchaseId) return { ...x };
    this.sessions.set(s.id, { ...s }); return { ...s };
  }
  async getSession(id: string) { const s = this.sessions.get(id); return s ? { ...s } : null; }
  async getSessionByPurchase(pid: string) { for (const s of this.sessions.values()) if (s.purchaseId === pid) return { ...s }; return null; }
  async casSession(id: string, pred: (s: SessionRecord) => boolean, patch: Patch<SessionRecord>) {
    await tick();
    const s = this.sessions.get(id);
    if (!s || !pred(s)) return null;
    const n = { ...s, ...patch }; this.sessions.set(id, n); return { ...n };
  }
  async listSessionsByStatus(st: SessionStatus) { return [...this.sessions.values()].filter((s) => s.status === st).map((s) => ({ ...s })); }

  users = new Map<string, UserRecord>();
  otps: OtpRecord[] = [];
  notifications: NotificationRecord[] = [];
  audit: AuditRecord[] = [];
  blocked = new Map<string, BlockedDevice>();
  promotions = new Map<string, Promotion>();
  settingsMap: Record<string, string> = {};

  async getUser(id: string) { const u = this.users.get(id); return u ? { ...u } : null; }
  async getUserByPhone(phone: string) { for (const u of this.users.values()) if (u.phone === phone && u.role === "customer") return { ...u }; return null; }
  async getAdminByEmail(email: string) { for (const u of this.users.values()) if (u.role === "admin" && u.email === email.toLowerCase()) return { ...u }; return null; }
  async createUser(u: UserRecord) {
    if (u.phone) for (const x of this.users.values()) if (x.phone === u.phone && x.role === u.role) return { ...x };
    this.users.set(u.id, { ...u }); return { ...u };
  }
  async updateUser(id: string, patch: Patch<UserRecord>) { const u = this.users.get(id); if (u) this.users.set(id, { ...u, ...patch }); }
  async listCustomers(q: string | null) {
    const t = q?.toLowerCase() ?? "";
    return [...this.users.values()].filter((u) => u.role === "customer" && (!t || (u.phone ?? "").includes(t) || (u.name ?? "").toLowerCase().includes(t))).map((u) => ({ ...u }));
  }
  async createOtp(o: OtpRecord) { this.otps.push({ ...o }); }
  async getLatestOtp(phone: string) { const l = this.otps.filter((o) => o.phone === phone).sort((a, b) => a.createdAt.localeCompare(b.createdAt)); const o = l.at(-1); return o ? { ...o } : null; }
  async casOtp(id: string, pred: (o: OtpRecord) => boolean, patch: Patch<OtpRecord>) {
    await tick(); const i = this.otps.findIndex((o) => o.id === id); const o = this.otps[i];
    if (!o || !pred(o)) return null; const n = { ...o, ...patch }; this.otps[i] = n; return { ...n };
  }

  async listAllPackages() { return [...this.packages.values()].sort((a, b) => a.displayOrder - b.displayOrder); }
  async createPackage(p: InternetPackage) { this.packages.set(p.id, { ...p }); }
  async updatePackage(id: string, patch: Patch<InternetPackage>) { const p = this.packages.get(id); if (p) this.packages.set(id, { ...p, ...patch }); }
  async deletePackage(id: string) { this.packages.delete(id); }

  async listPurchases(f: PurchaseFilter) {
    return [...this.purchases.values()].filter((p) =>
      (!f.customerId || p.customerId === f.customerId) && (!f.packageId || p.packageId === f.packageId) && (!f.phone || (p.phone ?? "").includes(f.phone)) &&
      (!f.from || p.createdAt >= f.from) && (!f.to || p.createdAt <= f.to)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((p) => ({ ...p }));
  }
  async listSessions(f: SessionFilter) {
    return [...this.sessions.values()].filter((s) => (!f.customerId || s.customerId === f.customerId) && (!f.statuses || f.statuses.includes(s.status))).map((s) => ({ ...s }));
  }
  async listLedger(f: LedgerFilter): Promise<LedgerRow[]> {
    const rows = this.ledger.filter((l) => (!f.customerId || l.customerId === f.customerId) && (!f.from || l.createdAt >= f.from))
      .map((l): LedgerRow => ({ id: l.id, customerId: l.customerId, type: l.type, points: l.points, previousBalance: l.previousBalance, newBalance: l.newBalance, referenceId: l.referenceId, relatedPaymentId: l.relatedPaymentId, description: l.description, createdAt: l.createdAt }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
    return f.limit ? rows.slice(0, f.limit) : rows;
  }
  async listAllRewards() { return [...this.rewards.values()].map((r) => ({ ...r })); }

  async getSettings() { return { ...this.settingsMap }; }
  async setSettings(v: Record<string, string>) { Object.assign(this.settingsMap, v); }
  async createNotification(n: NotificationRecord) { this.notifications.push({ ...n }); }
  async listNotifications(c: string, limit: number) { return this.notifications.filter((n) => n.customerId === c).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit); }
  async markNotificationsRead(c: string) { this.notifications.forEach((n) => { if (n.customerId === c) n.read = true; }); }
  async addAudit(a: AuditRecord) { this.audit.push({ ...a }); }
  async listAudit(limit: number) { return [...this.audit].reverse().slice(0, limit); }
  async listBlockedDevices() { return [...this.blocked.values()]; }
  async blockDevice(d: BlockedDevice) { this.blocked.set(d.mac, { ...d }); }
  async unblockDevice(mac: string) { this.blocked.delete(mac); }
  async isDeviceBlocked(mac: string) { return this.blocked.has(mac); }
  async listPromotions() { return [...this.promotions.values()]; }
  async savePromotion(p: Promotion) { this.promotions.set(p.id, { ...p }); }
}
