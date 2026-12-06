/**
 * CUSTOMER-SIDE CONTRACTS (auth, account, rewards history, notifications, reconnect).
 * All responses use ApiResponse<T> from contracts.ts. Auth is an httpOnly cookie set by the backend
 * (frontend must send credentials: "include"). Paths are relative to /api.
 *
 *   POST /auth/otp/request   body OtpRequest             -> OtpRequestResponse
 *   POST /auth/otp/verify    body OtpVerifyRequest       -> CustomerProfile   (sets cookie)
 *   POST /auth/logout                                    -> {}
 *   GET  /me                                             -> CustomerProfile | null
 *   PUT  /me                 body {name: string}         -> CustomerProfile
 *   GET  /account                                        -> AccountSummary          (401 if not signed in)
 *   GET  /account/receipts                               -> ReceiptsResponse         (401 if not signed in; own purchases only)
 *   GET  /rewards/history                                -> PointsHistoryItem[]      (401 if not signed in)
 *   POST /sessions/reconnect body ReconnectRequest       -> ReconnectResponse        (401 if not signed in)
 *   GET  /notifications                                  -> NotificationItem[]       (401 if not signed in)
 *   POST /notifications/read                             -> {}
 *   GET  /branding                                       -> Branding                 (public)
 */
import type { IsoTimestamp, Ksh, Points, PointsTransactionType, SessionStatus, PaymentStatus } from "../types/index.ts";
import type { RewardsSummary } from "./contracts.ts";

export interface CustomerProfile { id: string; phone: string; name: string | null }
export interface OtpRequest { phone: string }
export interface OtpRequestResponse { sent: true; retryAfterSeconds: number }
export interface OtpVerifyRequest { phone: string; code: string }

export interface PurchaseHistoryItem {
  purchaseId: string; packageName: string; price: Ksh; pointsUsed: Points; mpesaAmount: Ksh;
  status: "awaiting_payment" | "paid" | "failed"; paymentStatus: PaymentStatus | "not_required"; receipt: string | null; createdAt: IsoTimestamp;
}
export interface SessionItem {
  sessionId: string; purchaseId: string; packageName: string; status: SessionStatus;
  startTime: IsoTimestamp | null; expiryTime: IsoTimestamp | null; clientMac: string;
}
/** Receipt-style purchase: the existing purchase record plus duration and the linked session's timing. */
export interface ReceiptItem extends PurchaseHistoryItem {
  durationMinutes: number; sessionStatus: SessionStatus | null; startTime: IsoTimestamp | null; expiryTime: IsoTimestamp | null;
}
export interface ReceiptsResponse {
  /** totalSpentKsh = cash paid by M-Pesa on paid purchases. pointsSpent = points redeemed on paid purchases. Both integers. */
  summary: { totalSpentKsh: Ksh; packagesPurchased: number; pointsSpent: Points; mostRecent: ReceiptItem | null };
  items: ReceiptItem[];
}
export interface PointsHistoryItem {
  id: string; type: PointsTransactionType; points: Points; previousBalance: Points; newBalance: Points; description: string; createdAt: IsoTimestamp;
}
export interface AccountSummary {
  profile: CustomerProfile; rewards: RewardsSummary | null; purchases: PurchaseHistoryItem[]; sessions: SessionItem[];
}
export interface ReconnectRequest { contextId: string }
export interface ReconnectResponse {
  reconnected: boolean;
  /** Present when reconnected. */
  purchaseId?: string;
  /** When not reconnected: "NO_ACTIVE_SESSION" | "ACTIVATING" | "UNAVAILABLE" */
  reason?: string;
}
export interface NotificationItem { id: string; kind: "payment_success" | "payment_failed" | "activated" | "expired" | "points_earned" | "points_redeemed" | "promo"; message: string; read: boolean; createdAt: IsoTimestamp }
export interface Branding { businessName: string; supportContact: string; supportPhone: string; tagline: string }
