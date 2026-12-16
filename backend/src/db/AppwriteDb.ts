
import { Client, TablesDB, ID, Query, type Models } from "node-appwrite";

import {
  DEFAULT_REWARD_SETTINGS,
  type BlockedDevice,
  type InternetPackage,
  type PaymentStatus,
  type Promotion,
  type RewardSettings,
  type SessionStatus,
} from "@starlink/shared";

import type {
  AuditRecord,
  Db,
  LedgerEntryInput,
  LedgerFilter,
  LedgerResult,
  LedgerRow,
  NotificationRecord,
  OtpRecord,
  Patch,
  PaymentRecord,
  PurchaseFilter,
  PurchaseRecord,
  RewardsRecord,
  SessionFilter,
  SessionRecord,
  UserRecord,
} from "./types.ts";

import { settingDocId } from "./schema.ts";
import type { PortalClientContext } from "../services/omada/OmadaPort.ts";

type Doc = Models.Row & Record<string, unknown>;

type RowData = Record<string, unknown>;

const isConflict = (e: unknown): boolean =>
  typeof e === "object" && e !== null &&
  "code" in e && (e as { code?: number }).code === 409;

const isNotFound = (e: unknown): boolean =>
  typeof e === "object" && e !== null &&
  "code" in e && (e as { code?: number }).code === 404;

const n = (v: unknown): number | null =>
  typeof v === "number" ? v : null;

const str = (v: unknown): string | null =>
  typeof v === "string" ? v : null;

/**
 * Remove undefined values before sending data to Appwrite.
 * Null is retained for optional columns.
 */
function clean(data: RowData): RowData {
  return Object.fromEntries(
    Object.entries(data).filter(([, value]) => value !== undefined)
  );
}

/**
 * In-process mutex.
 *
 * IMPORTANT:
 * This protects operations only within ONE running backend process.
 * It does not provide distributed locking.
 */
class KeyedMutex {
  private tails = new Map<string, Promise<unknown>>();

  async run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();

    const next = previous
      .catch(() => undefined)
      .then(fn);

    this.tails.set(key, next);

    try {
      return await next;
    } finally {
      if (this.tails.get(key) === next) {
        this.tails.delete(key);
      }
    }
  }
}

export class AppwriteDb implements Db {
  private readonly db: TablesDB;
  private readonly mutex = new KeyedMutex();

  constructor(
    cfg: {
      endpoint: string;
      projectId: string;
      apiKey: string;
    },
    private readonly dbId: string
  ) {
    const client = new Client()
      .setEndpoint(cfg.endpoint)
      .setProject(cfg.projectId)
      .setKey(cfg.apiKey);

    this.db = new TablesDB(client);
  }

  // ============================================================
  // CORE TABLESDB HELPERS
  // ============================================================

  private async get(
    table: string,
    id: string
  ): Promise<Doc | null> {
    try {
      return await this.db.getRow({
        databaseId: this.dbId,
        tableId: table,
        rowId: id,
      }) as Doc;
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  private async list(
    table: string,
    queries: string[] = []
  ): Promise<Doc[]> {
    const result = await this.db.listRows({
      databaseId: this.dbId,
      tableId: table,
      queries: [...queries, Query.limit(500)],
    });

    return result.rows as Doc[];
  }

  /**
   * Retrieve every row using cursor pagination.
   * Prevents reporting and reconciliation from silently
   * stopping at the first page.
   */
  private async listAll(
    table: string,
    queries: string[] = []
  ): Promise<Doc[]> {
    const output: Doc[] = [];
    let cursor: string | undefined;

    for (;;) {
      const q = [...queries, Query.limit(100)];

      if (cursor) {
        q.push(Query.cursorAfter(cursor));
      }

      const result = await this.db.listRows({
        databaseId: this.dbId,
        tableId: table,
        queries: q,
      });

      const rows = result.rows as Doc[];

      output.push(...rows);

      if (rows.length < 100) break;

      const last = rows[rows.length - 1];

      if (!last?.$id) {
        throw new Error(
          `Pagination failed for table "${table}": missing row ID.`
        );
      }

      cursor = last.$id;
    }

    return output;
  }

  private async create(
    table: string,
    id: string,
    data: RowData
  ): Promise<Doc> {
    return await this.db.createRow({
      databaseId: this.dbId,
      tableId: table,
      rowId: id,
      data: clean(data),
    }) as Doc;
  }

  private async update(
    table: string,
    id: string,
    data: RowData
  ): Promise<Doc> {
    return await this.db.updateRow({
      databaseId: this.dbId,
      tableId: table,
      rowId: id,
      data: clean(data),
    }) as Doc;
  }

  private async remove(
    table: string,
    id: string
  ): Promise<void> {
    await this.db.deleteRow({
      databaseId: this.dbId,
      tableId: table,
      rowId: id,
    });
  }

  // ============================================================
  // PACKAGES
  // ============================================================

  private toPackage(d: Doc): InternetPackage {
    return {
      id: d.$id,
      name: d["name"] as string,
      description: str(d["description"]) ?? "",
      price: d["price"] as number,
      durationMinutes: d["durationMinutes"] as number,
      dataLimitMB: n(d["dataLimitMB"]),
      downloadSpeedMbps: n(d["downloadSpeedMbps"]),
      uploadSpeedMbps: n(d["uploadSpeedMbps"]),
      category: d["category"] as string,
      isActive: d["isActive"] === true,
      isFeatured: d["isFeatured"] === true,
      displayOrder: (d["displayOrder"] as number) ?? 0,
      promoPriceKsh: n(d["promoPriceKsh"]),
      promoEndsAt: str(d["promoEndsAt"]),
    };
  }

  async getPackage(id: string) {
    const d = await this.get("packages", id);
    return d ? this.toPackage(d) : null;
  }

  async listActivePackages() {
    return (
      await this.list("packages", [
        Query.equal("isActive", true),
        Query.orderAsc("displayOrder"),
      ])
    ).map((d) => this.toPackage(d));
  }

  async listAllPackages() {
    return (
      await this.listAll("packages", [
        Query.orderAsc("displayOrder"),
      ])
    ).map((d) => this.toPackage(d));
  }

  async createPackage(p: InternetPackage) {
    const { id, ...rest } = p;

    await this.create("packages", id, {
      ...rest,
      createdAt: new Date().toISOString(),
    });
  }

  async updatePackage(
    id: string,
    patch: Patch<InternetPackage>
  ) {
    const { id: _ignored, ...rest } = patch as Patch<InternetPackage> & {
      id?: string;
    };

    await this.update("packages", id, rest as RowData);
  }

  async deletePackage(id: string) {
    await this.remove("packages", id);
  }

  // ============================================================
  // SETTINGS / REWARDS CONFIGURATION
  // ============================================================

  async getRewardSettings(): Promise<RewardSettings> {
    const docs = await this.listAll("system_settings", [
      Query.startsWith("settingName", "rewards."),
    ]);

    const values = new Map(
      docs.map((d) => [
        d["settingName"] as string,
        Number(d["settingValue"]),
      ])
    );

    const pick = (key: string, fallback: number) => {
      const value = values.get(key);

      return value !== undefined &&
        Number.isInteger(value) &&
        value > 0
        ? value
        : fallback;
    };

    return {
      earnUnitKsh: pick(
        "rewards.earnUnitKsh",
        DEFAULT_REWARD_SETTINGS.earnUnitKsh
      ),
      redeemValueKsh: pick(
        "rewards.redeemValueKsh",
        DEFAULT_REWARD_SETTINGS.redeemValueKsh
      ),
      minRedemptionPoints: pick(
        "rewards.minRedemptionPoints",
        DEFAULT_REWARD_SETTINGS.minRedemptionPoints
      ),
    };
  }

  async getSettings(): Promise<Record<string, string>> {
    const docs = await this.listAll("system_settings");

    const result: Record<string, string> = {};

    for (const d of docs) {
      result[d["settingName"] as string] =
        d["settingValue"] as string;
    }

    return result;
  }

  async setSettings(values: Record<string, string>) {
    const now = new Date().toISOString();

    for (const [name, value] of Object.entries(values)) {
      const id = settingDocId(name);

      const existing = await this.get("system_settings", id);

      if (existing) {
        await this.update("system_settings", id, {
          settingValue: value,
          updatedAt: now,
        });
      } else {
        try {
          await this.create("system_settings", id, {
            settingName: name,
            settingValue: value,
            updatedAt: now,
          });
        } catch (error) {
          if (!isConflict(error)) throw error;

          // Another request may have created this setting.
          await this.update("system_settings", id, {
            settingValue: value,
            updatedAt: now,
          });
        }
      }
    }
  }

  // ============================================================
  // OMADA PORTAL CONTEXTS
  // ============================================================

  async createContext(
    id: string,
    c: PortalClientContext,
    expiresAt: string
  ) {
    await this.create("portal_contexts", id, {
      clientMac: c.clientMac,
      apMac: c.apMac,
      ssidName: c.ssidName,
      radioId: c.radioId,
      site: c.site,
      rawParams: JSON.stringify(c.raw).slice(0, 4000),
      expiresAt,
      createdAt: new Date().toISOString(),
    });
  }

  async getContext(
    id: string
  ): Promise<PortalClientContext | null> {
    const d = await this.get("portal_contexts", id);

    if (!d) return null;

    const expiry = new Date(
      d["expiresAt"] as string
    ).getTime();

    if (!Number.isFinite(expiry) || expiry < Date.now()) {
      return null;
    }

    let raw: Record<string, string> = {};

    try {
      raw = JSON.parse(
        d["rawParams"] as string
      ) as Record<string, string>;
    } catch {
      // Invalid raw parameters must not break portal access.
    }

    return {
      clientMac: d["clientMac"] as string,
      apMac: str(d["apMac"]),
      ssidName: str(d["ssidName"]),
      radioId: n(d["radioId"]),
      site: str(d["site"]),
      raw,
    };
  }

  // ============================================================
  // REWARDS
  // ============================================================

  private toRewards(d: Doc): RewardsRecord {
    return {
      customerId: d["customerId"] as string,
      available: d["availablePoints"] as number,
      lifetimeEarned: d["lifetimePointsEarned"] as number,
      lifetimeRedeemed: d["lifetimePointsRedeemed"] as number,
      version: d["version"] as number,
    };
  }

  async getRewards(customerId: string) {
    const d = await this.get("customer_rewards", customerId);
    return d ? this.toRewards(d) : null;
  }

  async applyLedger(
    e: LedgerEntryInput,
    expectedVersion: number
  ): Promise<LedgerResult> {
    if (!Number.isInteger(e.points) || e.points === 0) {
      throw new Error("Invalid ledger points amount.");
    }
    if (!e.customerId || !e.referenceId) {
      throw new Error("Ledger customerId and referenceId are required.");
    }

    const tx = await this.db.createTransaction({ ttl: 60 });

    try {
      // Read the balance as part of the same transaction whose writes are committed.
      let rewardDoc: Doc | null = null;
      try {
        rewardDoc = await this.db.getRow({
          databaseId: this.dbId,
          tableId: "customer_rewards",
          rowId: e.customerId,
          transactionId: tx.$id,
        }) as Doc;
      } catch (error) {
        if (!isNotFound(error)) throw error;
      }

      const current = rewardDoc ? this.toRewards(rewardDoc) : null;
      if ((current?.version ?? 0) !== expectedVersion) {
        await this.db.updateTransaction({ transactionId: tx.$id, rollback: true });
        return { ok: false, reason: "VERSION_CONFLICT" };
      }

      const previousBalance = current?.available ?? 0;
      const newBalance = previousBalance + e.points;
      if (newBalance < 0) {
        await this.db.updateTransaction({ transactionId: tx.$id, rollback: true });
        return { ok: false, reason: "INSUFFICIENT" };
      }

      const now = new Date().toISOString();
      const rewardFields = {
        availablePoints: newBalance,
        version: (current?.version ?? 0) + 1,
        updatedAt: now,
        lifetimePointsEarned:
          (current?.lifetimeEarned ?? 0) +
          (e.type === "purchase_reward" || e.type === "promotional_bonus" ? e.points : 0),
        lifetimePointsRedeemed:
          (current?.lifetimeRedeemed ?? 0) +
          (e.type === "redemption" ? -e.points : 0),
      };

      // Unique referenceId index is the cross-process idempotency guard.
      await this.db.createRow({
        databaseId: this.dbId,
        tableId: "points_transactions",
        rowId: ID.unique(),
        transactionId: tx.$id,
        data: clean({
          customerId: e.customerId,
          transactionType: e.type,
          pointsAmount: e.points,
          previousBalance,
          newBalance,
          referenceId: e.referenceId,
          relatedPaymentId: e.relatedPaymentId,
          description: e.description,
          createdAt: now,
        }),
      });

      if (current) {
        await this.db.updateRow({
          databaseId: this.dbId,
          tableId: "customer_rewards",
          rowId: e.customerId,
          transactionId: tx.$id,
          data: rewardFields,
        });
      } else {
        await this.db.createRow({
          databaseId: this.dbId,
          tableId: "customer_rewards",
          rowId: e.customerId,
          transactionId: tx.$id,
          data: { customerId: e.customerId, ...rewardFields },
        });
      }

      await this.db.updateTransaction({ transactionId: tx.$id, commit: true });
      return { ok: true, previousBalance, newBalance };
    } catch (error) {
      try {
        await this.db.updateTransaction({ transactionId: tx.$id, rollback: true });
      } catch {
        // Transaction may already have failed, expired, or committed.
      }

      if (isConflict(error)) {
        // The unique reference index and reward-row version conflict both surface
        // at commit time. Check the idempotency key first, then the version.
        const duplicate = await this.list("points_transactions", [
          Query.equal("referenceId", e.referenceId),
        ]);
        if (duplicate.length > 0) {
          return { ok: false, reason: "DUPLICATE" };
        }

        const latest = await this.getRewards(e.customerId);
        if ((latest?.version ?? 0) !== expectedVersion) {
          return { ok: false, reason: "VERSION_CONFLICT" };
        }
      }

      throw error;
    }
  }
  async listAllRewards() {
    return (
      await this.listAll("customer_rewards")
    ).map((d) => this.toRewards(d));
  }

  // ============================================================
  // PURCHASES
  // ============================================================

  private toPurchase(d: Doc): PurchaseRecord {
    return {
      id: d.$id,
      contextId: d["contextId"] as string,
      customerId: str(d["customerId"]),
      phone: str(d["phone"]),
      packageId: d["packageId"] as string,
      packageName: d["packageName"] as string,
      price: d["price"] as number,
      durationMinutes: d["durationMinutes"] as number,
      downloadSpeedMbps: n(d["downloadSpeedMbps"]),
      uploadSpeedMbps: n(d["uploadSpeedMbps"]),
      dataLimitMB: n(d["dataLimitMB"]),
      pointsUsed: d["pointsUsed"] as number,
      mpesaAmount: d["mpesaAmount"] as number,
      paymentId: str(d["paymentId"]),
      status: d["status"] as PurchaseRecord["status"],
      pointsEarned: d["pointsEarned"] as number,
      createdAt: d["createdAt"] as string,
    };
  }

  async createPurchase(p: PurchaseRecord) {
    const { id, ...rest } = p;

    await this.create("purchases", id, rest);
  }

  async getPurchase(id: string) {
    const d = await this.get("purchases", id);
    return d ? this.toPurchase(d) : null;
  }

  async updatePurchase(
    id: string,
    patch: Patch<PurchaseRecord>
  ) {
    const { id: _ignored, ...rest } =
      patch as Patch<PurchaseRecord> & { id?: string };

    await this.update("purchases", id, rest as RowData);
  }

  async listPurchases(f: PurchaseFilter) {
    const q: string[] = [
      Query.orderDesc("createdAt"),
    ];

    if (f.customerId) {
      q.push(Query.equal("customerId", f.customerId));
    }

    if (f.packageId) {
      q.push(Query.equal("packageId", f.packageId));
    }

    if (f.from) {
      q.push(Query.greaterThanEqual("createdAt", f.from));
    }

    if (f.to) {
      q.push(Query.lessThanEqual("createdAt", f.to));
    }

    const rows = (
      await this.listAll("purchases", q)
    ).map((d) => this.toPurchase(d));

    return f.phone
      ? rows.filter((p) =>
          (p.phone ?? "").includes(f.phone as string)
        )
      : rows;
  }

  // ============================================================
  // PAYMENTS
  // ============================================================

  private toPayment(d: Doc): PaymentRecord {
    return {
      id: d.$id,
      purchaseId: d["purchaseId"] as string,
      customerId: str(d["customerId"]),
      phone: d["phoneNumber"] as string,
      amount: d["amount"] as number,
      packageId: d["packageId"] as string,
      paymentMethod: d["paymentMethod"] as "mpesa",
      checkoutRequestId: str(d["checkoutRequestId"]),
      merchantRequestId: str(d["merchantRequestId"]),
      mpesaReceiptNumber: str(d["mpesaReceiptNumber"]),
      status: d["transactionStatus"] as PaymentStatus,
      callbackReference: str(d["callbackReference"]),
      failureReason: str(d["failureReason"]),
      createdAt: d["createdAt"] as string,
      verifiedAt: str(d["verifiedAt"]),
    };
  }

  private fromPaymentPatch(
    p: Patch<PaymentRecord>
  ): RowData {
    const {
      id: _id,
      phone,
      status,
      ...rest
    } = p as Patch<PaymentRecord> & { id?: string };

    const out: RowData = { ...rest };

    if (phone !== undefined) {
      out["phoneNumber"] = phone;
    }

    if (status !== undefined) {
      out["transactionStatus"] = status;
    }

    return out;
  }

  async createPayment(p: PaymentRecord) {
    const {
      id,
      phone,
      status,
      ...rest
    } = p;

    await this.create("payments", id, {
      ...rest,
      phoneNumber: phone,
      transactionStatus: status,
    });
  }

  async getPayment(id: string) {
    const d = await this.get("payments", id);
    return d ? this.toPayment(d) : null;
  }

  async getPaymentByCheckoutId(checkoutId: string) {
    const rows = await this.list("payments", [
      Query.equal("checkoutRequestId", checkoutId),
    ]);

    return rows[0] ? this.toPayment(rows[0]) : null;
  }

  async listPaymentsByStatus(status: PaymentStatus) {
    return (
      await this.listAll("payments", [
        Query.equal("transactionStatus", status),
        Query.orderAsc("createdAt"),
      ])
    ).map((d) => this.toPayment(d));
  }

  async casPayment(
    id: string,
    predicate: (p: PaymentRecord) => boolean,
    patch: Patch<PaymentRecord>
  ): Promise<PaymentRecord | null> {
    return this.mutex.run(`payment:${id}`, async () => {
      const tx = await this.db.createTransaction({ ttl: 60 });
      try {
        let raw: Doc;
        try {
          raw = await this.db.getRow({
            databaseId: this.dbId,
            tableId: "payments",
            rowId: id,
            transactionId: tx.$id,
          }) as Doc;
        } catch (error) {
          if (isNotFound(error)) {
            await this.db.updateTransaction({ transactionId: tx.$id, rollback: true });
            return null;
          }
          throw error;
        }

        const current = this.toPayment(raw);
        if (!predicate(current)) {
          await this.db.updateTransaction({ transactionId: tx.$id, rollback: true });
          return null;
        }

        await this.db.updateRow({
          databaseId: this.dbId,
          tableId: "payments",
          rowId: id,
          transactionId: tx.$id,
          data: clean(this.fromPaymentPatch(patch)),
        });
        await this.db.updateTransaction({ transactionId: tx.$id, commit: true });
        return { ...current, ...patch };
      } catch (error) {
        try {
          await this.db.updateTransaction({ transactionId: tx.$id, rollback: true });
        } catch {
          // Transaction may already have failed or expired.
        }
        if (isConflict(error) || isNotFound(error)) return null;
        throw error;
      }
    });
  }
  // ============================================================
  // WIFI SESSIONS
  // ============================================================

  private toSession(d: Doc): SessionRecord {
    return {
      id: d.$id,
      purchaseId: d["purchaseId"] as string,
      customerId: str(d["customerId"]),
      phone: str(d["phoneNumber"]),
      clientMac: d["clientMac"] as string,
      packageId: d["packageId"] as string,
      durationMinutes: d["durationMinutes"] as number,
      downloadSpeedMbps: n(d["downloadSpeedMbps"]),
      uploadSpeedMbps: n(d["uploadSpeedMbps"]),
      dataLimitMB: n(d["dataLimitMB"]),
      status: d["status"] as SessionStatus,
      authorizationStatus:
        d["authorizationStatus"] as SessionRecord["authorizationStatus"],
      attempts: d["attempts"] as number,
      lastError: str(d["lastError"]),
      lastAttemptAt: str(d["lastAttemptAt"]),
      startTime: str(d["startTime"]),
      expiryTime: str(d["expiryTime"]),
      version: (d["version"] as number) ?? 0,
    };
  }

  async createSessionIfAbsent(
    s: SessionRecord
  ): Promise<SessionRecord> {
    // The unique index on purchaseId is the cross-process guarantee.
    // The mutex only avoids redundant reads inside this Node process.
    return this.mutex.run(`session-purchase:${s.purchaseId}`, async () => {
      const existing = await this.getSessionByPurchase(s.purchaseId);
      if (existing) return existing;

      const { id, phone, ...rest } = s;
      try {
        await this.create("wifi_sessions", id, {
          ...rest,
          phoneNumber: phone,
          version: 0,
        });
        return s;
      } catch (error) {
        if (!isConflict(error)) throw error;
        const duplicate = await this.getSessionByPurchase(s.purchaseId);
        if (duplicate) return duplicate;
        throw error;
      }
    });
  }

  async getSession(id: string) {
    const d = await this.get("wifi_sessions", id);
    return d ? this.toSession(d) : null;
  }

  async getSessionByPurchase(purchaseId: string) {
    const rows = await this.list("wifi_sessions", [
      Query.equal("purchaseId", purchaseId),
    ]);

    return rows[0] ? this.toSession(rows[0]) : null;
  }

  async listSessionsByStatus(status: SessionStatus) {
    return (
      await this.listAll("wifi_sessions", [
        Query.equal("status", status),
        Query.orderAsc("expiryTime"),
      ])
    ).map((d) => this.toSession(d));
  }

  async casSession(
    id: string,
    predicate: (s: SessionRecord) => boolean,
    patch: Patch<SessionRecord>
  ): Promise<SessionRecord | null> {
    return this.mutex.run(`session:${id}`, async () => {
      const tx = await this.db.createTransaction({ ttl: 60 });
      try {
        let raw: Doc;
        try {
          raw = await this.db.getRow({
            databaseId: this.dbId,
            tableId: "wifi_sessions",
            rowId: id,
            transactionId: tx.$id,
          }) as Doc;
        } catch (error) {
          if (isNotFound(error)) {
            await this.db.updateTransaction({ transactionId: tx.$id, rollback: true });
            return null;
          }
          throw error;
        }

        const current = this.toSession(raw);
        if (!predicate(current)) {
          await this.db.updateTransaction({ transactionId: tx.$id, rollback: true });
          return null;
        }

        const { phone, version: _callerVersion, ...rest } = patch;
        const data: RowData = {
          ...rest,
          version: (current.version ?? 0) + 1,
        };
        if (phone !== undefined) data["phoneNumber"] = phone;

        await this.db.updateRow({
          databaseId: this.dbId,
          tableId: "wifi_sessions",
          rowId: id,
          transactionId: tx.$id,
          data: clean(data),
        });
        await this.db.updateTransaction({ transactionId: tx.$id, commit: true });
        return { ...current, ...patch, version: (current.version ?? 0) + 1 };
      } catch (error) {
        try {
          await this.db.updateTransaction({ transactionId: tx.$id, rollback: true });
        } catch {
          // Transaction may already have failed or expired.
        }
        if (isConflict(error) || isNotFound(error)) return null;
        throw error;
      }
    });
  }
  async listSessions(f: SessionFilter) {
    const q: string[] = [];

    if (f.customerId) {
      q.push(Query.equal("customerId", f.customerId));
    }

    if (f.statuses) {
      q.push(Query.equal("status", f.statuses));
    }

    return (
      await this.listAll("wifi_sessions", q)
    ).map((d) => this.toSession(d));
  }

  // ============================================================
  // USERS / AUTHENTICATION
  // ============================================================

  private toUser(d: Doc): UserRecord {
    return {
      id: d.$id,
      name: str(d["name"]),
      phone: str(d["phoneNumber"]),
      email: str(d["email"]),
      role: d["role"] as UserRecord["role"],
      accountStatus:
        d["accountStatus"] as UserRecord["accountStatus"],
      passwordHash: str(d["passwordHash"]),
      createdAt: d["createdAt"] as string,
    };
  }

  async getUser(id: string) {
    const d = await this.get("users", id);
    return d ? this.toUser(d) : null;
  }

  async getUserByPhone(phone: string) {
    const rows = await this.list("users", [
      Query.equal("phoneNumber", phone),
      Query.equal("role", "customer"),
    ]);

    return rows[0] ? this.toUser(rows[0]) : null;
  }

  async getAdminByEmail(email: string) {
    const rows = await this.list("users", [
      Query.equal("email", email),
      Query.equal("role", "admin"),
    ]);

    return rows[0] ? this.toUser(rows[0]) : null;
  }

  async createUser(u: UserRecord): Promise<UserRecord> {
    const { id, phone, ...rest } = u;

    try {
      await this.create("users", id, {
        ...rest,
        phoneNumber: phone,
      });

      return u;
    } catch (error) {
      if (isConflict(error) && u.phone) {
        const existing = await this.getUserByPhone(u.phone);

        if (existing) return existing;
      }

      throw error;
    }
  }

  async updateUser(
    id: string,
    patch: Patch<UserRecord>
  ) {
    const {
      id: _id,
      phone,
      ...rest
    } = patch as Patch<UserRecord> & { id?: string };

    const out: RowData = { ...rest };

    if (phone !== undefined) {
      out["phoneNumber"] = phone;
    }

    await this.update("users", id, out);
  }

  async listCustomers(q: string | null) {
    const all = (
      await this.listAll("users", [
        Query.equal("role", "customer"),
      ])
    ).map((d) => this.toUser(d));

    const term = q?.toLowerCase();

    return term
      ? all.filter((u) =>
          (u.phone ?? "").includes(term) ||
          (u.name ?? "").toLowerCase().includes(term)
        )
      : all;
  }

  // ============================================================
  // OTP
  // ============================================================

  async createOtp(o: OtpRecord) {
    const { id, phone, ...rest } = o;

    await this.create("otp_challenges", id, {
      ...rest,
      phoneNumber: phone,
    });
  }

  private toOtp(d: Doc): OtpRecord {
    return {
      id: d.$id,
      phone: d["phoneNumber"] as string,
      codeHash: d["codeHash"] as string,
      expiresAt: d["expiresAt"] as string,
      attempts: d["attempts"] as number,
      consumed: d["consumed"] === true,
      createdAt: d["createdAt"] as string,
    };
  }

  async getLatestOtp(phone: string) {
    const rows = await this.list("otp_challenges", [
      Query.equal("phoneNumber", phone),
      Query.orderDesc("createdAt"),
      Query.limit(1),
    ]);

    return rows[0] ? this.toOtp(rows[0]) : null;
  }

  async casOtp(
    id: string,
    predicate: (o: OtpRecord) => boolean,
    patch: Patch<OtpRecord>
  ): Promise<OtpRecord | null> {
    return this.mutex.run(`otp:${id}`, async () => {
      const tx = await this.db.createTransaction({ ttl: 60 });
      try {
        let raw: Doc;
        try {
          raw = await this.db.getRow({
            databaseId: this.dbId,
            tableId: "otp_challenges",
            rowId: id,
            transactionId: tx.$id,
          }) as Doc;
        } catch (error) {
          if (isNotFound(error)) {
            await this.db.updateTransaction({ transactionId: tx.$id, rollback: true });
            return null;
          }
          throw error;
        }

        const current = this.toOtp(raw);
        if (!predicate(current)) {
          await this.db.updateTransaction({ transactionId: tx.$id, rollback: true });
          return null;
        }

        const { phone, ...rest } = patch;
        const data: RowData = { ...rest };
        if (phone !== undefined) data["phoneNumber"] = phone;

        await this.db.updateRow({
          databaseId: this.dbId,
          tableId: "otp_challenges",
          rowId: id,
          transactionId: tx.$id,
          data: clean(data),
        });
        await this.db.updateTransaction({ transactionId: tx.$id, commit: true });
        return { ...current, ...patch };
      } catch (error) {
        try {
          await this.db.updateTransaction({ transactionId: tx.$id, rollback: true });
        } catch {
          // Transaction may already have failed or expired.
        }
        if (isConflict(error) || isNotFound(error)) return null;
        throw error;
      }
    });
  }
  // ============================================================
  // POINTS LEDGER / REPORTING
  // ============================================================

  async listLedger(
    f: LedgerFilter
  ): Promise<LedgerRow[]> {
    const q: string[] = [
      Query.orderDesc("createdAt"),
    ];

    if (f.customerId) {
      q.push(Query.equal("customerId", f.customerId));
    }

    if (f.from) {
      q.push(Query.greaterThanEqual("createdAt", f.from));
    }

    if (f.limit) {
      q.push(Query.limit(f.limit));
    }

    const docs = f.limit
      ? await this.list("points_transactions", q)
      : await this.listAll("points_transactions", q);

    return docs.map((d): LedgerRow => ({
      id: d.$id,
      customerId: d["customerId"] as string,
      type: d["transactionType"] as LedgerRow["type"],
      points: d["pointsAmount"] as number,
      previousBalance: d["previousBalance"] as number,
      newBalance: d["newBalance"] as number,
      referenceId: d["referenceId"] as string,
      relatedPaymentId: str(d["relatedPaymentId"]),
      description: str(d["description"]) ?? "",
      createdAt: d["createdAt"] as string,
    }));
  }

  // ============================================================
  // NOTIFICATIONS
  // ============================================================

  async createNotification(n: NotificationRecord) {
    const { id, ...rest } = n;

    await this.create("notifications", id, rest);
  }

  async listNotifications(
    customerId: string,
    limit: number
  ) {
    return (
      await this.list("notifications", [
        Query.equal("customerId", customerId),
        Query.orderDesc("createdAt"),
        Query.limit(Math.max(1, Math.min(limit, 500))),
      ])
    ).map((d): NotificationRecord => ({
      id: d.$id,
      customerId,
      kind: d["kind"] as NotificationRecord["kind"],
      message: d["message"] as string,
      read: d["read"] === true,
      createdAt: d["createdAt"] as string,
    }));
  }

  async markNotificationsRead(customerId: string) {
    const docs = await this.listAll("notifications", [
      Query.equal("customerId", customerId),
      Query.equal("read", false),
    ]);

    for (const d of docs) {
      await this.update("notifications", d.$id, {
        read: true,
      });
    }
  }

  // ============================================================
  // AUDIT LOGS
  // ============================================================

  async addAudit(a: AuditRecord) {
    const { id, ...rest } = a;

    await this.create("audit_logs", id, rest);
  }

  async listAudit(limit: number) {
    return (
      await this.list("audit_logs", [
        Query.orderDesc("timestamp"),
        Query.limit(Math.max(1, Math.min(limit, 500))),
      ])
    ).map((d): AuditRecord => ({
      id: d.$id,
      actorId: d["actorId"] as string,
      action: d["action"] as string,
      entityType: d["entityType"] as string,
      entityId: d["entityId"] as string,
      details: str(d["details"]),
      timestamp: d["timestamp"] as string,
    }));
  }

  // ============================================================
  // BLOCKED DEVICES
  // ============================================================

  private macId(mac: string): string {
    return mac.replace(/[^0-9A-Fa-f]/g, "").toUpperCase();
  }

  async listBlockedDevices() {
    return (
      await this.listAll("blocked_devices")
    ).map((d): BlockedDevice => ({
      mac: d["clientMac"] as string,
      reason: str(d["reason"]) ?? "",
      createdAt: d["createdAt"] as string,
    }));
  }

  async blockDevice(dv: BlockedDevice) {
    const id = this.macId(dv.mac);

    try {
      await this.create("blocked_devices", id, {
        clientMac: dv.mac,
        reason: dv.reason,
        createdAt: dv.createdAt,
      });
    } catch (error) {
      if (!isConflict(error)) throw error;
    }
  }

  async unblockDevice(mac: string) {
    try {
      await this.remove(
        "blocked_devices",
        this.macId(mac)
      );
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
  }

  async isDeviceBlocked(mac: string) {
    return (
      await this.get(
        "blocked_devices",
        this.macId(mac)
      )
    ) !== null;
  }

  // ============================================================
  // PROMOTIONS
  // ============================================================

  async listPromotions() {
    return (
      await this.listAll("promotions")
    ).map((d): Promotion => ({
      id: d.$id,
      name: d["name"] as string,
      kind: d["kind"] as Promotion["kind"],
      bonusPoints: d["bonusPoints"] as number,
      multiplierPercent: d["multiplierPercent"] as number,
      isActive: d["isActive"] === true,
      startsAt: str(d["startsAt"]),
      endsAt: str(d["endsAt"]),
    }));
  }

  async savePromotion(p: Promotion) {
    const { id, ...rest } = p;

    const existing = await this.get("promotions", id);

    if (existing) {
      await this.update("promotions", id, rest);
    } else {
      try {
        await this.create("promotions", id, rest);
      } catch (error) {
        if (!isConflict(error)) throw error;

        await this.update("promotions", id, rest);
      }
    }
  }
}
