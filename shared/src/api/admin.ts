/**
 * ADMIN CONTRACTS. Paths relative to /api/admin. Auth: httpOnly cookie from POST /admin/login
 * (frontend must send credentials: "include"). Every endpoint returns ApiResponse<T>.
 * 401 = not signed in, 403 = signed in but not admin.
 *
 *   POST /admin/login                    body AdminLoginRequest                -> AdminProfile (sets cookie)
 *   POST /admin/logout                                                         -> {}
 *   GET  /admin/me                                                             -> AdminProfile
 *   GET  /admin/overview                                                       -> OverviewStats
 *   GET  /admin/packages                                                       -> InternetPackage[]  (all, incl. inactive)
 *   POST /admin/packages                 body AdminPackageInput                -> InternetPackage
 *   PUT  /admin/packages/:id             body AdminPackageInput                -> InternetPackage
 *   DELETE /admin/packages/:id                                                 -> {deleted: boolean, deactivated: boolean}   (deactivates if it has purchases)
 *   GET  /admin/customers?q=                                                   -> AdminCustomerRow[]
 *   GET  /admin/customers/:id                                                  -> AdminCustomerDetail
 *   POST /admin/customers/:id/adjust-points   body AdjustPointsRequest         -> {newBalance: number}
 *   POST /admin/sessions/:id/disconnect                                        -> {}
 *   POST /admin/sessions/:id/extend      body ExtendSessionRequest             -> {expiryTime: string}
 *   POST /admin/devices/block            body BlockDeviceRequest               -> {}
 *   DELETE /admin/devices/:mac                                                 -> {}
 *   GET  /admin/devices/blocked                                                -> BlockedDevice[]
 *   GET  /admin/transactions?from&to&status&packageId&phone&method             -> AdminTransactionRow[]
 *   GET  /admin/sessions?scope=live|expiring|expired|all&soon=<minutes>             -> AdminSessionsResponse
 *   GET  /admin/network                                                        -> NetworkOverview
 *   GET  /admin/rewards                                                        -> RewardsOverview
 *   PUT  /admin/rewards/settings         body RewardAdminSettings              -> RewardAdminSettings
 *   POST /admin/rewards/bonus            body AwardBonusRequest                -> {newBalance: number}
 *   POST /admin/rewards/promotions       body PromotionInput                   -> Promotion
 *   PUT  /admin/rewards/promotions/:id   body PromotionInput                   -> Promotion
 *   GET  /admin/settings                                                       -> AdminSettings
 *   PUT  /admin/settings                 body AdminSettingsInput               -> AdminSettings
 *   GET  /admin/audit                                                          -> AuditEntry[]  (latest 200)
 */
import type { IsoTimestamp, Ksh, Points, SessionStatus, PaymentStatus } from "../types/index.ts";
import type { PointsHistoryItem, PurchaseHistoryItem, SessionItem } from "./account.ts";

export interface AdminLoginRequest { email: string; password: string }
export interface AdminProfile { id: string; email: string; name: string | null }

export interface DayAmount { date: string; amount: Ksh }
export interface DayPoints { date: string; earned: Points; redeemed: Points }
export interface OverviewStats {
  revenue: { total: Ksh; today: Ksh; week: Ksh; month: Ksh };
  activeClients: number; totalCustomers: number; totalSessions: number;
  successfulTransactions: number; failedTransactions: number; expiredSessions: number;
  pointsEarned: Points; pointsRedeemed: Points; outstandingPoints: Points; outstandingValueKsh: Ksh;
  revenueByDay: DayAmount[];   // last 14 days, Africa/Nairobi dates YYYY-MM-DD
  pointsByDay: DayPoints[];    // last 14 days
}

export interface AdminPackageInput {
  name: string; description: string; price: Ksh; durationMinutes: number; dataLimitMB: number | null;
  downloadSpeedMbps: number | null; uploadSpeedMbps: number | null; category: string;
  isActive: boolean; isFeatured: boolean; displayOrder: number; promoPriceKsh: number | null; promoEndsAt: IsoTimestamp | null;
}

export interface AdminCustomerRow { id: string; name: string | null; phone: string; points: Points; totalSpent: Ksh; activeSessions: number; status: "active" | "blocked"; createdAt: IsoTimestamp }
export interface AdminCustomerDetail {
  profile: { id: string; name: string | null; phone: string; status: "active" | "blocked"; createdAt: IsoTimestamp };
  points: Points; lifetimeEarned: Points; lifetimeRedeemed: Points; totalSpent: Ksh;
  purchases: PurchaseHistoryItem[]; sessions: SessionItem[]; pointsHistory: PointsHistoryItem[];
}
export interface AdjustPointsRequest { points: number; reason: string }   // signed integer, reason >= 5 chars
export interface ExtendSessionRequest { minutes: number }                  // 1..10080
export interface BlockDeviceRequest { mac: string; reason: string }
export interface BlockedDevice { mac: string; reason: string; createdAt: IsoTimestamp }

export interface AdminTransactionRow {
  purchaseId: string; date: IsoTimestamp; phone: string | null; packageName: string; price: Ksh;
  method: "mpesa" | "points" | "split"; receipt: string | null; pointsUsed: Points; mpesaAmount: Ksh;
  status: PaymentStatus | "points_paid" | "awaiting_payment" | "failed";
}

export type SessionScope = "live" | "expiring" | "expired" | "all";
export interface AdminSessionRow {
  sessionId: string; customerId: string | null; name: string | null; phone: string | null; packageName: string; clientMac: string;
  status: SessionStatus; startTime: IsoTimestamp | null; expiryTime: IsoTimestamp | null;
  /** Seconds left at `serverTime`; null when there is no expiry yet. Never negative. */
  remainingSeconds: number | null; expiringSoon: boolean;
}
export interface AdminSessionsResponse {
  serverTime: IsoTimestamp; soonMinutes: number;
  counts: { live: number; expiring: number; expired: number };
  rows: AdminSessionRow[];
}

export interface NetworkOverview {
  controller: { configured: boolean; status: "connected" | "unreachable" | "not_configured"; message: string; adapter: string };
  sites: Array<{ id: string; name: string }>;
  accessPoints: Array<{ mac: string; name: string; model: string | null }>;
  clients: Array<{ mac: string; authorized: boolean; ip: string | null; ssid: string | null }>;
  failedAuthorizations: Array<{ sessionId: string; clientMac: string; status: SessionStatus; error: string | null; attempts: number; purchaseId: string }>;
  health: { activeSessions: number; stuckActivating: number; failedSessions: number };
}

export interface RewardAdminSettings { earnUnitKsh: number; redeemValueKsh: number; minRedemptionPoints: number; expiryDays: number; promotionsEnabled: boolean }
export interface Promotion { id: string; name: string; kind: "bonus_points" | "multiplier"; bonusPoints: number; multiplierPercent: number; isActive: boolean; startsAt: IsoTimestamp | null; endsAt: IsoTimestamp | null }
export interface PromotionInput { name: string; kind: "bonus_points" | "multiplier"; bonusPoints: number; multiplierPercent: number; isActive: boolean; startsAt: IsoTimestamp | null; endsAt: IsoTimestamp | null }
export interface AwardBonusRequest { customerId: string; points: number; reason: string }
export interface RewardsOverview {
  settings: RewardAdminSettings; inCirculation: Points; outstandingValueKsh: Ksh; totalEarned: Points; totalRedeemed: Points;
  byDay: DayPoints[]; ranking: Array<{ customerId: string; phone: string; points: Points; lifetimeEarned: Points }>; promotions: Promotion[];
}

export interface AdminSettings {
  businessName: string; tagline: string; supportContact: string; supportPhone: string; sessionExpiryRetrySeconds: number; smsEnabled: boolean;
  integrations: { mpesa: { configured: boolean; env: string }; omada: { configured: boolean; adapter: string }; sms: { configured: boolean } };
}
export type AdminSettingsInput = Pick<AdminSettings, "businessName" | "tagline" | "supportContact" | "supportPhone" | "sessionExpiryRetrySeconds" | "smsEnabled">;
export interface AuditEntry { id: string; actorId: string; action: string; entityType: string; entityId: string; details: string | null; timestamp: IsoTimestamp }
