import type { InternetPackage, PaymentStatus, SessionStatus, Ksh, Points, IsoTimestamp } from "../types/index.ts";

export interface ApiOk<T> { ok: true; data: T }
export interface ApiErr { ok: false; error: { code: string; message: string } }
export type ApiResponse<T> = ApiOk<T> | ApiErr;

/** Raw redirect params from Omada, forwarded once so the backend can store them. */
export interface PortalContextRequest { params: Record<string, string> }
export interface PortalContextResponse { contextId: string; hasClient: boolean }

export interface InitiatePaymentRequest {
  contextId: string;
  packageId: string;
  phone: string;
  pointsToUse: Points;
}
export interface InitiatePaymentResponse {
  purchaseId: string;
  price: Ksh;
  pointsUsed: Points;
  mpesaAmount: Ksh;
  /** false when points covered the full price, so no STK prompt is sent. */
  stkSent: boolean;
}

/** Customer-safe view of a purchase. The UI shows "connected" only when connection === "active". */
export interface PurchaseStatusResponse {
  purchaseId: string;
  packageName: string;
  payment: PaymentStatus | "not_required";
  session: SessionStatus;
  connection: "waiting_payment" | "activating" | "active" | "failed" | "expired";
  startTime: IsoTimestamp | null;
  expiryTime: IsoTimestamp | null;
  pointsEarned: Points;
  pointsBalance: Points | null;
}

export interface RewardsSummary {
  available: Points;
  creditValueKsh: Ksh;
  lifetimeEarned: Points;
  lifetimeRedeemed: Points;
  minRedemption: Points;
}
export type PackagesResponse = InternetPackage[];
