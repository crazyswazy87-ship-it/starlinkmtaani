/** Integer whole Kenyan shillings. */
export type Ksh = number;
export type Points = number;
export type IsoTimestamp = string;

export type PaymentStatus =
  | "pending"
  | "initiated"
  | "successful"
  | "failed"
  | "cancelled"
  | "expired"
  | "reconciliation_required";

export type SessionStatus =
  | "pending_payment"
  | "payment_confirmed"
  | "activating"
  | "active"
  | "expiring"
  | "expired"
  | "disconnected"
  | "failed"
  | "reconnection_pending";

export type PointsTransactionType =
  | "purchase_reward"
  | "promotional_bonus"
  | "redemption"
  | "admin_adjustment"
  | "refund_reversal"
  | "expiration";

export interface InternetPackage {
  id: string;
  name: string;
  description: string;
  price: Ksh;
  durationMinutes: number;
  dataLimitMB: number | null;
  downloadSpeedMbps: number | null;
  uploadSpeedMbps: number | null;
  category: string;
  isActive: boolean;
  isFeatured: boolean;
  displayOrder: number;
  /** Optional promotional price (integer KSh). Active while promoEndsAt is null or in the future. */
  promoPriceKsh: number | null;
  promoEndsAt: IsoTimestamp | null;
}

export interface RewardSettings {
  earnUnitKsh: number;
  redeemValueKsh: number;
  minRedemptionPoints: number;
}
