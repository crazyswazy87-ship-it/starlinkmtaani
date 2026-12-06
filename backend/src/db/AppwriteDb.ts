/**
 * Appwrite implementation of Db. UNTESTED against a live Appwrite project.
 *
 * Concurrency model (IMPORTANT): Appwrite has no conditional update, so compare-and-set and ledger writes
 * are serialised with an in-process keyed mutex. This is only correct while exactly ONE backend process
 * runs. Money-critical idempotency does not depend on the mutex: it is enforced by Appwrite unique indexes
 * (ledger referenceId, payment checkoutRequestId, one session per purchaseId). To scale out, move the
 * CAS/ledger paths behind a Postgres/Redis lock or an Appwrite Function with its own serialisation.
 *
 * Crash window: applyLedger writes the ledger row, then the balance. If the process dies between the two,
 * reconcileBalance() rebuilds the balance from the ledger (run it from a periodic worker).
 */
import { Client, Databases, ID, Query, type Models } from "node-appwrite";
import { DEFAULT_REWARD_SETTINGS, type BlockedDevice, type InternetPackage, type PaymentStatus, type Promotion, type RewardSettings, type SessionStatus } from "@starlink/shared";
import type { AuditRecord, Db, LedgerEntryInput, LedgerFilter, LedgerResult, LedgerRow, NotificationRecord, OtpRecord, Patch, PaymentRecord, PurchaseFilter, PurchaseRecord, RewardsRecord, SessionFilter, SessionRecord, UserRecord } from "./types.ts";
import { settingDocId } from "./schema.ts";
import type { PortalClientContext } from "../services/omada/OmadaPort.ts";

type Doc = Models.Document & Record<string, unknown>;
class KeyedMutex {
  private tails = new Map<string, Promise<unknown>>();
  async run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(key) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    this.tails.set(key, next);
    try { return await next; } finally { if (this.tails.get(key) === next) this.tails.delete(key); }
  }
}
const isConflict = (e: unknown) => typeof e === "object" && e !== null && (e as { code?: number }).code === 409;
const isNotFound = (e: unknown) => typeof e === "object" && e !== null && (e as { code?: number }).code === 404;
const n = (v: unknown): number | null => (typeof v === "number" ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

export class AppwriteDb implements Db {
  private readonly db: Databases;
  private readonly mutex = new KeyedMutex();
  constructor(cfg: { endpoint: string; projectId: string; apiKey: string }, private readonly dbId: string) {
    this.db = new Databases(new Client().setEndpoint(cfg.endpoint).setProject(cfg.projectId).setKey(cfg.apiKey));
  }
  private async get(col: string, id: string): Promise<Doc | null> {
    try { return (await this.db.getDocument(this.dbId, col, id)) as Doc; } catch (e) { if (isNotFound(e)) return null; throw e; }
  }
  private async list(col: string, queries: string[]): Promise<Doc[]> {
    return (await this.db.listDocuments(this.dbId, col, [...queries, Query.limit(500)])).documents as Doc[];
  }
  /** Follows cursors so reporting never silently truncates at one page. */
  private async listAll(col: string, queries: string[] = []): Promise<Doc[]> {
    const out: Doc[] = []; let cursor: string | undefined;
    for (;;) {
      const q = [...queries, Query.limit(100)]; if (cursor) q.push(Query.cursorAfter(cursor));
      const page = (await this.db.listDocuments(this.dbId, col, q)).documents as Doc[];
      out.push(...page); if (page.length < 100) break; cursor = page[page.length - 1]?.$id;
    }
    return out;
  }

  // ---- packages / settings / contexts ----
  private toPackage(d: Doc): InternetPackage {
    return { id: d.$id, name: d["name"] as string, description: str(d["description"]) ?? "", price: d["price"] as number, durationMinutes: d["durationMinutes"] as number,
      dataLimitMB: n(d["dataLimitMB"]), downloadSpeedMbps: n(d["downloadSpeedMbps"]), uploadSpeedMbps: n(d["uploadSpeedMbps"]), category: d["category"] as string,
      isActive: d["isActive"] === true, isFeatured: d["isFeatured"] === true, displayOrder: (d["displayOrder"] as number) ?? 0, promoPriceKsh: n(d["promoPriceKsh"]), promoEndsAt: str(d["promoEndsAt"]) };
  }
  async getPackage(id: string) { const d = await this.get("packages", id); return d ? this.toPackage(d) : null; }
  async listActivePackages() { return (await this.list("packages", [Query.equal("isActive", true), Query.orderAsc("displayOrder")])).map((d) => this.toPackage(d)); }

  async getRewardSettings(): Promise<RewardSettings> {
    const docs = await this.list("system_settings", [Query.startsWith("settingName", "rewards.")]);
    const m = new Map(docs.map((d) => [d["settingName"] as string, Number(d["settingValue"])]));
    const pick = (k: string, def: number) => { const v = m.get(k); return v !== undefined && Number.isInteger(v) && v > 0 ? v : def; };
    return { earnUnitKsh: pick("rewards.earnUnitKsh", DEFAULT_REWARD_SETTINGS.earnUnitKsh), redeemValueKsh: pick("rewards.redeemValueKsh", DEFAULT_REWARD_SETTINGS.redeemValueKsh),
      minRedemptionPoints: pick("rewards.minRedemptionPoints", DEFAULT_REWARD_SETTINGS.minRedemptionPoints) };
  }

  async createContext(id: string, c: PortalClientContext, expiresAt: string) {
    await this.db.createDocument(this.dbId, "portal_contexts", id, { clientMac: c.clientMac, apMac: c.apMac, ssidName: c.ssidName, radioId: c.radioId, site: c.site,
      rawParams: JSON.stringify(c.raw).slice(0, 4000), expiresAt, createdAt: new Date().toISOString() });
  }
  async getContext(id: string): Promise<PortalClientContext | null> {
    const d = await this.get("portal_contexts", id);
    if (!d || new Date(d["expiresAt"] as string).getTime() < Date.now()) return null;
    let raw: Record<string, string> = {}; try { raw = JSON.parse(d["rawParams"] as string) as Record<string, string>; } catch { /* keep empty */ }
    return { clientMac: d["clientMac"] as string, apMac: str(d["apMac"]), ssidName: str(d["ssidName"]), radioId: n(d["radioId"]), site: str(d["site"]), raw };
  }

  // ---- rewards ledger ----
  private toRewards(d: Doc): RewardsRecord {
    return { customerId: d["customerId"] as string, available: d["availablePoints"] as number, lifetimeEarned: d["lifetimePointsEarned"] as number, lifetimeRedeemed: d["lifetimePointsRedeemed"] as number, version: d["version"] as number };
  }
  async getRewards(customerId: string) { const d = await this.get("customer_rewards", customerId); return d ? this.toRewards(d) : null; }

  applyLedger(e: LedgerEntryInput, expectedVersion: number): Promise<LedgerResult> {
    return this.mutex.run(`rewards:${e.customerId}`, async () => {
      const cur = await this.getRewards(e.customerId);
      if ((cur?.version ?? 0) !== expectedVersion) return { ok: false, reason: "VERSION_CONFLICT" };
      const prev = cur?.available ?? 0, next = prev + e.points;
      if (next < 0) return { ok: false, reason: "INSUFFICIENT" };
      try {
        // Unique index on referenceId makes a replay fail here with 409 before any balance changes.
        await this.db.createDocument(this.dbId, "points_transactions", ID.unique(), {
          customerId: e.customerId, transactionType: e.type, pointsAmount: e.points, previousBalance: prev, newBalance: next, referenceId: e.referenceId,
          relatedPaymentId: e.relatedPaymentId, description: e.description, createdAt: new Date().toISOString() });
      } catch (err) { if (isConflict(err)) return { ok: false, reason: "DUPLICATE" }; throw err; }
      const fields = { availablePoints: next, version: (cur?.version ?? 0) + 1, updatedAt: new Date().toISOString(),
        lifetimePointsEarned: (cur?.lifetimeEarned ?? 0) + (e.type === "purchase_reward" || e.type === "promotional_bonus" ? e.points : 0),
        lifetimePointsRedeemed: (cur?.lifetimeRedeemed ?? 0) + (e.type === "redemption" ? -e.points : 0) };
      if (cur) await this.db.updateDocument(this.dbId, "customer_rewards", e.customerId, fields);
      else await this.db.createDocument(this.dbId, "customer_rewards", e.customerId, { customerId: e.customerId, ...fields });
      return { ok: true, previousBalance: prev, newBalance: next };
    });
  }

  // ---- purchases ----
  private toPurchase(d: Doc): PurchaseRecord {
    return { id: d.$id, contextId: d["contextId"] as string, customerId: str(d["customerId"]), phone: str(d["phone"]), packageId: d["packageId"] as string, packageName: d["packageName"] as string,
      price: d["price"] as number, durationMinutes: d["durationMinutes"] as number, downloadSpeedMbps: n(d["downloadSpeedMbps"]), uploadSpeedMbps: n(d["uploadSpeedMbps"]), dataLimitMB: n(d["dataLimitMB"]),
      pointsUsed: d["pointsUsed"] as number, mpesaAmount: d["mpesaAmount"] as number, paymentId: str(d["paymentId"]), status: d["status"] as PurchaseRecord["status"], pointsEarned: d["pointsEarned"] as number, createdAt: d["createdAt"] as string };
  }
  async createPurchase(p: PurchaseRecord) { const { id, ...rest } = p; await this.db.createDocument(this.dbId, "purchases", id, rest); }
  async getPurchase(id: string) { const d = await this.get("purchases", id); return d ? this.toPurchase(d) : null; }
  async updatePurchase(id: string, patch: Patch<PurchaseRecord>) { await this.db.updateDocument(this.dbId, "purchases", id, patch as Record<string, unknown>); }

  // ---- payments ----
  private toPayment(d: Doc): PaymentRecord {
    return { id: d.$id, purchaseId: d["purchaseId"] as string, customerId: str(d["customerId"]), phone: d["phoneNumber"] as string, amount: d["amount"] as number, packageId: d["packageId"] as string, paymentMethod: "mpesa",
      checkoutRequestId: str(d["checkoutRequestId"]), merchantRequestId: str(d["merchantRequestId"]), mpesaReceiptNumber: str(d["mpesaReceiptNumber"]), status: d["transactionStatus"] as PaymentStatus,
      callbackReference: str(d["callbackReference"]), failureReason: str(d["failureReason"]), createdAt: d["createdAt"] as string, verifiedAt: str(d["verifiedAt"]) };
  }
  private fromPaymentPatch(p: Patch<PaymentRecord>): Record<string, unknown> {
    const { phone, status, ...rest } = p; const out: Record<string, unknown> = { ...rest };
    if (phone !== undefined) out["phoneNumber"] = phone; if (status !== undefined) out["transactionStatus"] = status; return out;
  }
  async createPayment(p: PaymentRecord) { const { id, phone, status, ...rest } = p; await this.db.createDocument(this.dbId, "payments", id, { ...rest, phoneNumber: phone, transactionStatus: status }); }
  async getPayment(id: string) { const d = await this.get("payments", id); return d ? this.toPayment(d) : null; }
  async getPaymentByCheckoutId(c: string) { const r = await this.list("payments", [Query.equal("checkoutRequestId", c)]); return r[0] ? this.toPayment(r[0]) : null; }
  async listPaymentsByStatus(s: PaymentStatus) { return (await this.list("payments", [Query.equal("transactionStatus", s)])).map((d) => this.toPayment(d)); }
  casPayment(id: string, pred: (p: PaymentRecord) => boolean, patch: Patch<PaymentRecord>) {
    return this.mutex.run(`payment:${id}`, async () => {
      const cur = await this.getPayment(id); if (!cur || !pred(cur)) return null;
      await this.db.updateDocument(this.dbId, "payments", id, this.fromPaymentPatch(patch));
      return { ...cur, ...patch };
    });
  }

  // ---- sessions ----
  private toSession(d: Doc): SessionRecord {
    return { id: d.$id, purchaseId: d["purchaseId"] as string, customerId: str(d["customerId"]), phone: str(d["phoneNumber"]), clientMac: d["clientMac"] as string, packageId: d["packageId"] as string,
      durationMinutes: d["durationMinutes"] as number, downloadSpeedMbps: n(d["downloadSpeedMbps"]), uploadSpeedMbps: n(d["uploadSpeedMbps"]), dataLimitMB: n(d["dataLimitMB"]), status: d["status"] as SessionStatus,
      authorizationStatus: d["authorizationStatus"] as SessionRecord["authorizationStatus"], attempts: d["attempts"] as number, lastError: str(d["lastError"]), lastAttemptAt: str(d["lastAttemptAt"]),
      startTime: str(d["startTime"]), expiryTime: str(d["expiryTime"]) };
  }
  async createSessionIfAbsent(s: SessionRecord): Promise<SessionRecord> {
    const { id, phone, ...rest } = s;
    try { await this.db.createDocument(this.dbId, "wifi_sessions", id, { ...rest, phoneNumber: phone, version: 0 }); return s; }
    catch (e) { if (!isConflict(e)) throw e; const ex = await this.getSessionByPurchase(s.purchaseId); if (ex) return ex; throw e; }
  }
  async getSession(id: string) { const d = await this.get("wifi_sessions", id); return d ? this.toSession(d) : null; }
  async getSessionByPurchase(pid: string) { const r = await this.list("wifi_sessions", [Query.equal("purchaseId", pid)]); return r[0] ? this.toSession(r[0]) : null; }
  async listSessionsByStatus(s: SessionStatus) { return (await this.list("wifi_sessions", [Query.equal("status", s)])).map((d) => this.toSession(d)); }
  casSession(id: string, pred: (s: SessionRecord) => boolean, patch: Patch<SessionRecord>) {
    return this.mutex.run(`session:${id}`, async () => {
      const cur = await this.getSession(id); if (!cur || !pred(cur)) return null;
      const { phone, ...rest } = patch; const out: Record<string, unknown> = { ...rest }; if (phone !== undefined) out["phoneNumber"] = phone;
      await this.db.updateDocument(this.dbId, "wifi_sessions", id, out);
      return { ...cur, ...patch };
    });
  }

  // ================= users / auth =================
  private toUser(d: Doc): UserRecord {
    return { id: d.$id, name: str(d["name"]), phone: str(d["phoneNumber"]), email: str(d["email"]), role: d["role"] as UserRecord["role"], accountStatus: d["accountStatus"] as UserRecord["accountStatus"], passwordHash: str(d["passwordHash"]), createdAt: d["createdAt"] as string };
  }
  async getUser(id: string) { const d = await this.get("users", id); return d ? this.toUser(d) : null; }
  async getUserByPhone(phone: string) { const r = await this.list("users", [Query.equal("phoneNumber", phone), Query.equal("role", "customer")]); return r[0] ? this.toUser(r[0]) : null; }
  async getAdminByEmail(email: string) { const r = await this.list("users", [Query.equal("email", email), Query.equal("role", "admin")]); return r[0] ? this.toUser(r[0]) : null; }
  async createUser(u: UserRecord): Promise<UserRecord> {
    const { id, phone, ...rest } = u;
    try { await this.db.createDocument(this.dbId, "users", id, { ...rest, phoneNumber: phone }); return u; }
    catch (e) { if (isConflict(e) && u.phone) { const ex = await this.getUserByPhone(u.phone); if (ex) return ex; } throw e; }
  }
  async updateUser(id: string, patch: Patch<UserRecord>) { const { phone, ...rest } = patch; const out: Record<string, unknown> = { ...rest }; if (phone !== undefined) out["phoneNumber"] = phone; await this.db.updateDocument(this.dbId, "users", id, out); }
  async listCustomers(q: string | null) {
    const all = (await this.listAll("users", [Query.equal("role", "customer")])).map((d) => this.toUser(d)); // fine at small scale; add a search index when this grows
    const t = q?.toLowerCase(); return t ? all.filter((u) => (u.phone ?? "").includes(t) || (u.name ?? "").toLowerCase().includes(t)) : all;
  }
  async createOtp(o: OtpRecord) { const { id, phone, ...rest } = o; await this.db.createDocument(this.dbId, "otp_challenges", id, { ...rest, phoneNumber: phone }); }
  private toOtp(d: Doc): OtpRecord { return { id: d.$id, phone: d["phoneNumber"] as string, codeHash: d["codeHash"] as string, expiresAt: d["expiresAt"] as string, attempts: d["attempts"] as number, consumed: d["consumed"] === true, createdAt: d["createdAt"] as string }; }
  async getLatestOtp(phone: string) { const r = await this.list("otp_challenges", [Query.equal("phoneNumber", phone), Query.orderDesc("createdAt"), Query.limit(1)]); return r[0] ? this.toOtp(r[0]) : null; }
  casOtp(id: string, pred: (o: OtpRecord) => boolean, patch: Patch<OtpRecord>) {
    return this.mutex.run(`otp:${id}`, async () => {
      const d = await this.get("otp_challenges", id); if (!d) return null; const cur = this.toOtp(d); if (!pred(cur)) return null;
      const { phone, ...rest } = patch; const out: Record<string, unknown> = { ...rest }; if (phone !== undefined) out["phoneNumber"] = phone;
      await this.db.updateDocument(this.dbId, "otp_challenges", id, out); return { ...cur, ...patch };
    });
  }

  // ================= packages (admin) =================
  async listAllPackages() { return (await this.listAll("packages", [Query.orderAsc("displayOrder")])).map((d) => this.toPackage(d)); }
  async createPackage(p: InternetPackage) { const { id, ...rest } = p; await this.db.createDocument(this.dbId, "packages", id, { ...rest, createdAt: new Date().toISOString() }); }
  async updatePackage(id: string, patch: Patch<InternetPackage>) { await this.db.updateDocument(this.dbId, "packages", id, patch as Record<string, unknown>); }
  async deletePackage(id: string) { await this.db.deleteDocument(this.dbId, "packages", id); }

  // ================= reporting lists =================
  async listPurchases(f: PurchaseFilter) {
    const q: string[] = [Query.orderDesc("createdAt")];
    if (f.customerId) q.push(Query.equal("customerId", f.customerId)); if (f.packageId) q.push(Query.equal("packageId", f.packageId));
    if (f.from) q.push(Query.greaterThanEqual("createdAt", f.from)); if (f.to) q.push(Query.lessThanEqual("createdAt", f.to));
    const rows = (await this.listAll("purchases", q)).map((d) => this.toPurchase(d));
    return f.phone ? rows.filter((p) => (p.phone ?? "").includes(f.phone as string)) : rows;
  }
  async listSessions(f: SessionFilter) {
    const q: string[] = []; if (f.customerId) q.push(Query.equal("customerId", f.customerId)); if (f.statuses) q.push(Query.equal("status", f.statuses));
    return (await this.listAll("wifi_sessions", q)).map((d) => this.toSession(d));
  }
  async listLedger(f: LedgerFilter): Promise<LedgerRow[]> {
    const q: string[] = [Query.orderDesc("createdAt")]; if (f.customerId) q.push(Query.equal("customerId", f.customerId)); if (f.from) q.push(Query.greaterThanEqual("createdAt", f.from));
    const docs = f.limit ? (await this.list("points_transactions", [...q, Query.limit(f.limit)])) : await this.listAll("points_transactions", q);
    return docs.map((d): LedgerRow => ({ id: d.$id, customerId: d["customerId"] as string, type: d["transactionType"] as LedgerRow["type"], points: d["pointsAmount"] as number, previousBalance: d["previousBalance"] as number, newBalance: d["newBalance"] as number, referenceId: d["referenceId"] as string, relatedPaymentId: str(d["relatedPaymentId"]), description: str(d["description"]) ?? "", createdAt: d["createdAt"] as string }));
  }
  async listAllRewards() { return (await this.listAll("customer_rewards")).map((d) => this.toRewards(d)); }

  // ================= settings / notifications / audit / devices / promotions =================
  async getSettings() { const m: Record<string, string> = {}; for (const d of await this.listAll("system_settings")) m[d["settingName"] as string] = d["settingValue"] as string; return m; }
  async setSettings(values: Record<string, string>) {
    const now = new Date().toISOString();
    for (const [name, value] of Object.entries(values)) {
      const id = settingDocId(name);
      try { await this.db.updateDocument(this.dbId, "system_settings", id, { settingValue: value, updatedAt: now }); }
      catch (e) { if (!isNotFound(e)) throw e; await this.db.createDocument(this.dbId, "system_settings", id, { settingName: name, settingValue: value, updatedAt: now }); }
    }
  }
  async createNotification(n: NotificationRecord) { const { id, ...rest } = n; await this.db.createDocument(this.dbId, "notifications", id, rest); }
  async listNotifications(customerId: string, limit: number) {
    return (await this.list("notifications", [Query.equal("customerId", customerId), Query.orderDesc("createdAt"), Query.limit(limit)])).map((d): NotificationRecord => ({ id: d.$id, customerId, kind: d["kind"] as NotificationRecord["kind"], message: d["message"] as string, read: d["read"] === true, createdAt: d["createdAt"] as string }));
  }
  async markNotificationsRead(customerId: string) { for (const d of await this.list("notifications", [Query.equal("customerId", customerId), Query.equal("read", false)])) await this.db.updateDocument(this.dbId, "notifications", d.$id, { read: true }); }
  async addAudit(a: AuditRecord) { const { id, ...rest } = a; await this.db.createDocument(this.dbId, "audit_logs", id, rest); }
  async listAudit(limit: number) {
    return (await this.list("audit_logs", [Query.orderDesc("timestamp"), Query.limit(limit)])).map((d): AuditRecord => ({ id: d.$id, actorId: d["actorId"] as string, action: d["action"] as string, entityType: d["entityType"] as string, entityId: d["entityId"] as string, details: str(d["details"]), timestamp: d["timestamp"] as string }));
  }
  private macId = (mac: string) => mac.replace(/[^0-9A-Fa-f]/g, "").toUpperCase();
  async listBlockedDevices() { return (await this.listAll("blocked_devices")).map((d): BlockedDevice => ({ mac: d["clientMac"] as string, reason: str(d["reason"]) ?? "", createdAt: d["createdAt"] as string })); }
  async blockDevice(dv: BlockedDevice) { try { await this.db.createDocument(this.dbId, "blocked_devices", this.macId(dv.mac), { clientMac: dv.mac, reason: dv.reason, createdAt: dv.createdAt }); } catch (e) { if (!isConflict(e)) throw e; } }
  async unblockDevice(mac: string) { try { await this.db.deleteDocument(this.dbId, "blocked_devices", this.macId(mac)); } catch (e) { if (!isNotFound(e)) throw e; } }
  async isDeviceBlocked(mac: string) { return (await this.get("blocked_devices", this.macId(mac))) !== null; }
  async listPromotions() { return (await this.listAll("promotions")).map((d): Promotion => ({ id: d.$id, name: d["name"] as string, kind: d["kind"] as Promotion["kind"], bonusPoints: d["bonusPoints"] as number, multiplierPercent: d["multiplierPercent"] as number, isActive: d["isActive"] === true, startsAt: str(d["startsAt"]), endsAt: str(d["endsAt"]) })); }
  async savePromotion(p: Promotion) {
    const { id, ...rest } = p;
    try { await this.db.updateDocument(this.dbId, "promotions", id, rest); } catch (e) { if (!isNotFound(e)) throw e; await this.db.createDocument(this.dbId, "promotions", id, rest); }
  }
}
