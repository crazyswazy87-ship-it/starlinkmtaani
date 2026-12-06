import { computeSplit, effectivePrice, pointsEarned, type Ksh } from "@starlink/shared";
import type { Db, PaymentRecord, PurchaseRecord } from "../../db/types.ts";
import type { MpesaPort } from "../mpesa/MpesaPort.ts";
import type { ParsedStkCallback } from "../mpesa/callback.ts";
import type { RewardsService } from "../rewards/RewardsService.ts";
import { MESSAGES, noopNotifier, type Notifier } from "../notifications/NotificationService.ts";

export type InitiateError =
  | "PACKAGE_UNAVAILABLE" | "CONTEXT_INVALID" | "AUTH_REQUIRED" | "POINTS_INVALID" | "PHONE_REQUIRED" | "STK_FAILED" | "POINTS_UNAVAILABLE" | "DEVICE_BLOCKED";

export type InitiateResult =
  | { ok: true; purchaseId: string; price: Ksh; pointsUsed: number; mpesaAmount: Ksh; stkSent: boolean }
  | { ok: false; error: InitiateError; message: string };

export interface PaymentDeps {
  db: Db;
  mpesa: MpesaPort;
  rewards: RewardsService;
  /** Called once a purchase is fully paid (verified M-Pesa or full points). Must not throw into the callback path. */
  onPaid: (purchaseId: string) => Promise<void>;
  now: () => Date;
  newId: () => string;
  notifier?: Notifier;
}

const CANCELLED_CODES = new Set([1032]);
const TIMEOUT_CODES = new Set([1037]);

export class PaymentService {
  private readonly notifier: Notifier;
  constructor(private readonly d: PaymentDeps) { this.notifier = d.notifier ?? noopNotifier; }

  async initiate(i: { contextId: string; customerId: string | null; packageId: string; phone: string | null; pointsToUse: number }): Promise<InitiateResult> {
    const { db } = this.d;
    const ctx = await db.getContext(i.contextId);
    if (!ctx) return { ok: false, error: "CONTEXT_INVALID", message: "Reconnect to the Wi-Fi and try again." };
    if (await db.isDeviceBlocked(ctx.clientMac)) return { ok: false, error: "DEVICE_BLOCKED", message: "This device can't purchase internet. Please contact support." };
    const pkg = await db.getPackage(i.packageId);
    if (!pkg || !pkg.isActive) return { ok: false, error: "PACKAGE_UNAVAILABLE", message: "That package is no longer available." };
    const price = effectivePrice(pkg, this.d.now()); // promo pricing is decided here, never by the client

    const settings = await db.getRewardSettings();
    let pointsUsed = 0;
    let mpesaAmount = price;
    if (i.pointsToUse > 0) {
      if (!i.customerId) return { ok: false, error: "AUTH_REQUIRED", message: "Sign in with your phone number to use Star Points." };
      const bal = (await db.getRewards(i.customerId))?.available ?? 0;
      const s = computeSplit(price, i.pointsToUse, bal, settings);
      if (!s.ok) return { ok: false, error: "POINTS_INVALID", message: "Those points can't be applied to this package." };
      pointsUsed = s.split.pointsUsed;
      mpesaAmount = s.split.mpesaAmount;
    }
    if (mpesaAmount > 0 && !i.phone) return { ok: false, error: "PHONE_REQUIRED", message: "Enter your M-PESA number." };

    const purchase: PurchaseRecord = {
      id: this.d.newId(), contextId: i.contextId, customerId: i.customerId, phone: i.phone,
      packageId: pkg.id, packageName: pkg.name, price, durationMinutes: pkg.durationMinutes,
      downloadSpeedMbps: pkg.downloadSpeedMbps, uploadSpeedMbps: pkg.uploadSpeedMbps, dataLimitMB: pkg.dataLimitMB,
      pointsUsed, mpesaAmount, paymentId: null, status: "awaiting_payment", pointsEarned: 0, createdAt: this.d.now().toISOString(),
    };
    await db.createPurchase(purchase);

    if (pointsUsed > 0 && i.customerId) {
      const r = await this.d.rewards.redeem(i.customerId, purchase.id, pointsUsed);
      if (r === "insufficient") {
        await db.updatePurchase(purchase.id, { status: "failed" });
        return { ok: false, error: "POINTS_UNAVAILABLE", message: "Your Star Points balance changed. Please try again." };
      }
      await this.notifier.notify(i.customerId, "points_redeemed", MESSAGES.redeemed(pointsUsed, pointsUsed * settings.redeemValueKsh));
    }

    if (mpesaAmount === 0) {
      await db.updatePurchase(purchase.id, { status: "paid" });
      await this.safeOnPaid(purchase.id);
      return { ok: true, purchaseId: purchase.id, price, pointsUsed, mpesaAmount, stkSent: false };
    }

    const payment: PaymentRecord = {
      id: this.d.newId(), purchaseId: purchase.id, customerId: i.customerId, phone: i.phone as string, amount: mpesaAmount,
      packageId: pkg.id, paymentMethod: "mpesa", checkoutRequestId: null, merchantRequestId: null, mpesaReceiptNumber: null,
      status: "pending", callbackReference: null, failureReason: null, createdAt: this.d.now().toISOString(), verifiedAt: null,
    };
    await db.createPayment(payment);
    await db.updatePurchase(purchase.id, { paymentId: payment.id });

    const stk = await this.d.mpesa.stkPush({ phone: payment.phone, amount: mpesaAmount, accountReference: purchase.id.slice(0, 12), description: pkg.name.slice(0, 13) });
    if (!stk.ok) {
      await db.casPayment(payment.id, (p) => p.status === "pending", { status: "failed", failureReason: stk.message });
      await this.failPurchase(purchase);
      return { ok: false, error: "STK_FAILED", message: "We couldn't send the M-PESA prompt. Please try again." };
    }
    await db.casPayment(payment.id, (p) => p.status === "pending", { status: "initiated", checkoutRequestId: stk.checkoutRequestId, merchantRequestId: stk.merchantRequestId });
    return { ok: true, purchaseId: purchase.id, price, pointsUsed, mpesaAmount, stkSent: true };
  }

  /** Processes a parsed Daraja callback. Safe to call repeatedly with the same callback. */
  async handleCallback(cb: ParsedStkCallback): Promise<"processed" | "duplicate" | "unknown" | "mismatch"> {
    const { db } = this.d;
    const payment = await db.getPaymentByCheckoutId(cb.checkoutRequestId);
    if (!payment) return "unknown";
    if (payment.merchantRequestId && payment.merchantRequestId !== cb.merchantRequestId) return "mismatch";
    const purchase = await db.getPurchase(payment.purchaseId);
    if (!purchase) return "unknown";

    if (cb.resultCode !== 0) {
      const updated = await this.markFailed(payment, purchase, cb.resultCode, cb.resultDesc, cb.checkoutRequestId);
      return updated ? "processed" : "duplicate";
    }

    // Success claimed. Verify the details before trusting it.
    if (cb.amount !== payment.amount || !cb.receipt) {
      await db.casPayment(payment.id, (p) => p.status === "initiated", { status: "reconciliation_required", failureReason: "Callback amount or receipt did not match", callbackReference: cb.checkoutRequestId });
      return "mismatch";
    }
    // A late success after expiry must be reconciled, never silently accepted.
    const late = await db.casPayment(payment.id, (p) => p.status === "expired", { status: "reconciliation_required", mpesaReceiptNumber: cb.receipt });
    if (late) return "processed";
    return (await this.completeSuccess(payment, purchase, cb.receipt, cb.checkoutRequestId)) ? "processed" : "duplicate";
  }

  /**
   * Reconciliation for payments whose callback never arrived: asks Daraja (authenticated STK Query) for the outcome.
   * ResultCode 0 from that authenticated call is treated as verified; the receipt number is unknown at this point.
   */
  async reconcile(minAgeMs: number, giveUpAfterMs: number): Promise<{ resolved: number; expired: number }> {
    const now = this.d.now().getTime();
    let resolved = 0, expired = 0;
    for (const p of await this.d.db.listPaymentsByStatus("initiated")) {
      const age = now - new Date(p.createdAt).getTime();
      if (age < minAgeMs || !p.checkoutRequestId) continue;
      const purchase = await this.d.db.getPurchase(p.purchaseId); if (!purchase) continue;
      const q = await this.d.mpesa.stkQuery(p.checkoutRequestId);
      if (q.ok) {
        const done = q.resultCode === 0
          ? await this.completeSuccess(p, purchase, null, `query:${p.checkoutRequestId}`)
          : await this.markFailed(p, purchase, q.resultCode, q.resultDesc, `query:${p.checkoutRequestId}`);
        if (done) resolved++;
      } else if (age >= giveUpAfterMs) {
        const u = await this.d.db.casPayment(p.id, (x) => x.status === "initiated", { status: "expired", failureReason: "No callback and no query result" });
        if (u) { await this.failPurchase(purchase); expired++; }
      }
    }
    return { resolved, expired };
  }

  private async markFailed(payment: PaymentRecord, purchase: PurchaseRecord, code: number, desc: string, ref: string): Promise<boolean> {
    const status = CANCELLED_CODES.has(code) ? "cancelled" : TIMEOUT_CODES.has(code) ? "expired" : "failed";
    const updated = await this.d.db.casPayment(payment.id, (p) => p.status === "initiated" || p.status === "pending", { status, failureReason: desc, callbackReference: ref });
    if (!updated) return false;
    await this.failPurchase(purchase);
    return true;
  }

  /** Single success path shared by callbacks and reconciliation. Returns false if another worker already completed it. */
  private async completeSuccess(payment: PaymentRecord, purchase: PurchaseRecord, receipt: string | null, ref: string): Promise<boolean> {
    const { db } = this.d;
    const ok = await db.casPayment(payment.id, (p) => p.status === "initiated" || p.status === "reconciliation_required", {
      status: "successful", mpesaReceiptNumber: receipt, callbackReference: ref, verifiedAt: this.d.now().toISOString(),
    });
    if (!ok) return false; // already processed: no second award, no second activation

    const settings = await db.getRewardSettings();
    const base = pointsEarned(payment.amount, settings);
    let total = 0;
    if (purchase.customerId) {
      if (base > 0) { await this.d.rewards.award(purchase.customerId, payment.id, base); total += base; }
      total += await this.d.rewards.awardPromotions(purchase.customerId, payment.id, base);
    }
    await db.updatePurchase(purchase.id, { status: "paid", pointsEarned: total });
    await this.notifier.notify(purchase.customerId, "payment_success", MESSAGES.paymentSuccess);
    if (total > 0) await this.notifier.notify(purchase.customerId, "points_earned", MESSAGES.earned(total));
    await this.safeOnPaid(purchase.id);
    return true;
  }

  private async failPurchase(purchase: PurchaseRecord): Promise<void> {
    await this.d.db.updatePurchase(purchase.id, { status: "failed" });
    if (purchase.customerId && purchase.pointsUsed > 0) await this.d.rewards.restore(purchase.customerId, purchase.id, purchase.pointsUsed);
    await this.notifier.notify(purchase.customerId, "payment_failed", MESSAGES.paymentFailed);
  }

  private async safeOnPaid(purchaseId: string): Promise<void> {
    try { await this.d.onPaid(purchaseId); } catch { /* activation worker retries; the paid record is already safe */ }
  }
}
