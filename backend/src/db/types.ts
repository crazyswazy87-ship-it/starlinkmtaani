import type { Ksh, Points, PaymentStatus, SessionStatus, PointsTransactionType, InternetPackage, RewardSettings, NotificationItem, Promotion, BlockedDevice } from "@starlink/shared";
import type { PortalClientContext } from "../services/omada/OmadaPort.ts";

export interface PurchaseRecord {
  id: string;
  contextId: string;
  customerId: string | null;
  phone: string | null;
  packageId: string;
  packageName: string;
  /** Snapshot taken at purchase time so later price edits cannot change an in-flight purchase. */
  price: Ksh;
  durationMinutes: number;
  downloadSpeedMbps: number | null;
  uploadSpeedMbps: number | null;
  dataLimitMB: number | null;
  pointsUsed: Points;
  mpesaAmount: Ksh;
  paymentId: string | null;
  status: "awaiting_payment" | "paid" | "failed";
  pointsEarned: Points;
  createdAt: string;
}

export interface PaymentRecord {
  id: string;
  purchaseId: string;
  customerId: string | null;
  phone: string;
  amount: Ksh;
  packageId: string;
  paymentMethod: "mpesa";
  checkoutRequestId: string | null;
  merchantRequestId: string | null;
  mpesaReceiptNumber: string | null;
  status: PaymentStatus;
  callbackReference: string | null;
  failureReason: string | null;
  createdAt: string;
  verifiedAt: string | null;
}

export interface SessionRecord {
  id: string;
  purchaseId: string;
  customerId: string | null;
  phone: string | null;
  clientMac: string;
  packageId: string;
  durationMinutes: number;
  downloadSpeedMbps: number | null;
  uploadSpeedMbps: number | null;
  dataLimitMB: number | null;
  status: SessionStatus;
  authorizationStatus: "pending" | "authorized" | "failed";
  attempts: number;
  lastError: string | null;
  lastAttemptAt: string | null;
  startTime: string | null;
  expiryTime: string | null;
  /** Appwrite row concurrency token. Incremented on every successful CAS update. */
  version?: number;
}

export interface RewardsRecord {
  customerId: string;
  available: Points;
  lifetimeEarned: Points;
  lifetimeRedeemed: Points;
  /** Incremented on every ledger write. Used for optimistic locking. */
  version: number;
}

export interface LedgerEntryInput {
  customerId: string;
  type: PointsTransactionType;
  /** Signed. Positive adds, negative spends. */
  points: Points;
  /** Globally unique. A repeat insert is a no-op (idempotency). */
  referenceId: string;
  relatedPaymentId: string | null;
  description: string;
}

export type LedgerResult =
  | { ok: true; previousBalance: Points; newBalance: Points }
  | { ok: false; reason: "DUPLICATE" | "VERSION_CONFLICT" | "INSUFFICIENT" };

export interface UserRecord {
  id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  role: "customer" | "admin";
  accountStatus: "active" | "blocked";
  /** PBKDF2 hash string. Admin accounts only. Never returned by any API. */
  passwordHash: string | null;
  createdAt: string;
}
export interface OtpRecord { id: string; phone: string; codeHash: string; expiresAt: string; attempts: number; consumed: boolean; createdAt: string }
export interface NotificationRecord { id: string; customerId: string; kind: NotificationItem["kind"]; message: string; read: boolean; createdAt: string }
export interface AuditRecord { id: string; actorId: string; action: string; entityType: string; entityId: string; details: string | null; timestamp: string }
export interface LedgerRow { id: string; customerId: string; type: PointsTransactionType; points: Points; previousBalance: Points; newBalance: Points; referenceId: string; relatedPaymentId: string | null; description: string; createdAt: string }
export interface PurchaseFilter { customerId?: string; from?: string; to?: string; packageId?: string; phone?: string }
export interface SessionFilter { customerId?: string; statuses?: SessionStatus[] }
export interface LedgerFilter { customerId?: string; from?: string; limit?: number }

export type Patch<T> = Partial<Omit<T, "id">>;

/**
 * Storage port. Every method documented as atomic MUST be atomic in the real adapter
 * (Appwrite: unique index + version-checked update). The in-memory fake is used by tests only.
 */
export interface Db {
  getPackage(id: string): Promise<InternetPackage | null>;
  getRewardSettings(): Promise<RewardSettings>;
  getContext(id: string): Promise<PortalClientContext | null>;
  createContext(id: string, ctx: PortalClientContext, expiresAt: string): Promise<void>;
  listActivePackages(): Promise<InternetPackage[]>;
  listPaymentsByStatus(status: PaymentStatus): Promise<PaymentRecord[]>;

  getRewards(customerId: string): Promise<RewardsRecord | null>;
  /**
   * Atomically: reject duplicate referenceId, check version === expectedVersion (0 when no record),
   * reject if balance would go negative, insert ledger row with previous/new balance, update balance.
   */
  applyLedger(entry: LedgerEntryInput, expectedVersion: number): Promise<LedgerResult>;

  createPurchase(p: PurchaseRecord): Promise<void>;
  getPurchase(id: string): Promise<PurchaseRecord | null>;
  updatePurchase(id: string, patch: Patch<PurchaseRecord>): Promise<void>;

  createPayment(p: PaymentRecord): Promise<void>;
  getPayment(id: string): Promise<PaymentRecord | null>;
  getPaymentByCheckoutId(checkoutRequestId: string): Promise<PaymentRecord | null>;
  /** Atomic compare-and-set: applies patch only if predicate(current) is true. Returns updated record or null. */
  casPayment(id: string, predicate: (p: PaymentRecord) => boolean, patch: Patch<PaymentRecord>): Promise<PaymentRecord | null>;

  /** Must enforce one session per purchase (unique purchaseId). Returns existing if present. */
  createSessionIfAbsent(s: SessionRecord): Promise<SessionRecord>;
  getSession(id: string): Promise<SessionRecord | null>;
  getSessionByPurchase(purchaseId: string): Promise<SessionRecord | null>;
  casSession(id: string, predicate: (s: SessionRecord) => boolean, patch: Patch<SessionRecord>): Promise<SessionRecord | null>;
  listSessionsByStatus(status: SessionStatus): Promise<SessionRecord[]>;

  // ---- users / auth ----
  getUser(id: string): Promise<UserRecord | null>;
  getUserByPhone(phone: string): Promise<UserRecord | null>;
  getAdminByEmail(email: string): Promise<UserRecord | null>;
  /** Must enforce unique phone. Returns the existing record on conflict. */
  createUser(u: UserRecord): Promise<UserRecord>;
  updateUser(id: string, patch: Patch<UserRecord>): Promise<void>;
  listCustomers(query: string | null): Promise<UserRecord[]>;
  createOtp(o: OtpRecord): Promise<void>;
  getLatestOtp(phone: string): Promise<OtpRecord | null>;
  casOtp(id: string, predicate: (o: OtpRecord) => boolean, patch: Patch<OtpRecord>): Promise<OtpRecord | null>;

  // ---- packages (admin) ----
  listAllPackages(): Promise<InternetPackage[]>;
  createPackage(p: InternetPackage): Promise<void>;
  updatePackage(id: string, patch: Patch<InternetPackage>): Promise<void>;
  deletePackage(id: string): Promise<void>;

  // ---- reporting lists ----
  listPurchases(f: PurchaseFilter): Promise<PurchaseRecord[]>;
  listSessions(f: SessionFilter): Promise<SessionRecord[]>;
  listLedger(f: LedgerFilter): Promise<LedgerRow[]>;
  listAllRewards(): Promise<RewardsRecord[]>;

  // ---- settings, notifications, audit, devices, promotions ----
  getSettings(): Promise<Record<string, string>>;
  setSettings(values: Record<string, string>): Promise<void>;
  createNotification(n: NotificationRecord): Promise<void>;
  listNotifications(customerId: string, limit: number): Promise<NotificationRecord[]>;
  markNotificationsRead(customerId: string): Promise<void>;
  addAudit(a: AuditRecord): Promise<void>;
  listAudit(limit: number): Promise<AuditRecord[]>;
  listBlockedDevices(): Promise<BlockedDevice[]>;
  blockDevice(d: BlockedDevice): Promise<void>;
  unblockDevice(mac: string): Promise<void>;
  isDeviceBlocked(mac: string): Promise<boolean>;
  listPromotions(): Promise<Promotion[]>;
  savePromotion(p: Promotion): Promise<void>;
}
