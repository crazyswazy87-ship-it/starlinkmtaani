import type { Points } from "@starlink/shared";
import type { Db, LedgerEntryInput } from "../../db/types.ts";

export type ApplyOutcome = "applied" | "duplicate" | "insufficient";
const MAX_RETRIES = 6;

/** All balance changes go through Db.applyLedger. Nothing else writes balances. */
export class RewardsService {
  constructor(private readonly db: Db, private readonly now: () => Date = () => new Date()) {}

  private async apply(entry: LedgerEntryInput): Promise<ApplyOutcome> {
    for (let i = 0; i < MAX_RETRIES; i++) {
      const current = await this.db.getRewards(entry.customerId);
      const r = await this.db.applyLedger(entry, current?.version ?? 0);
      if (r.ok) return "applied";
      if (r.reason === "DUPLICATE") return "duplicate";
      if (r.reason === "INSUFFICIENT") return "insufficient";
      // VERSION_CONFLICT: someone else wrote first. Re-read and retry.
    }
    throw new Error("rewards: too much contention");
  }

  async balance(customerId: string): Promise<Points> { return (await this.db.getRewards(customerId))?.available ?? 0; }

  /** Earn points for a verified M-Pesa payment. Idempotent per payment. */
  async award(customerId: string, paymentId: string, points: Points): Promise<ApplyOutcome> {
    if (points <= 0) return "duplicate";
    return this.apply({ customerId, type: "purchase_reward", points, referenceId: `earn:${paymentId}`, relatedPaymentId: paymentId, description: "Points earned on purchase" });
  }

  /** Spend points for a purchase. Idempotent per purchase. */
  async redeem(customerId: string, purchaseId: string, points: Points): Promise<ApplyOutcome> {
    return this.apply({ customerId, type: "redemption", points: -points, referenceId: `redeem:${purchaseId}`, relatedPaymentId: null, description: "Points redeemed for internet" });
  }

  /** Compensating entry when a purchase that used points does not complete. Idempotent. */
  async restore(customerId: string, purchaseId: string, points: Points): Promise<ApplyOutcome> {
    if (points <= 0) return "duplicate";
    return this.apply({ customerId, type: "refund_reversal", points, referenceId: `restore:${purchaseId}`, relatedPaymentId: null, description: "Points restored after unsuccessful purchase" });
  }

  /**
   * Applies active promotions to a verified payment. Bonus per promotion is idempotent per (promotion, payment).
   * Only runs while the admin has promotions enabled. Returns total bonus points actually granted.
   */
  async awardPromotions(customerId: string, paymentId: string, basePoints: Points): Promise<Points> {
    if ((await this.db.getSettings())["rewards.promotionsEnabled"] !== "true") return 0;
    const now = this.now().getTime();
    let total = 0;
    for (const p of await this.db.listPromotions()) {
      if (!p.isActive) continue;
      if (p.startsAt && new Date(p.startsAt).getTime() > now) continue;
      if (p.endsAt && new Date(p.endsAt).getTime() <= now) continue;
      const pts = p.kind === "bonus_points" ? p.bonusPoints : Math.floor((basePoints * (p.multiplierPercent - 100)) / 100);
      if (!Number.isInteger(pts) || pts <= 0) continue;
      const r = await this.apply({ customerId, type: "promotional_bonus", points: pts, referenceId: `promo:${p.id}:${paymentId}`, relatedPaymentId: paymentId, description: `Promotion: ${p.name}` });
      if (r === "applied") total += pts;
    }
    return total;
  }

  /** Admin: signed adjustment with a mandatory reason. `refId` makes retries idempotent. */
  adminAdjust(customerId: string, points: Points, reason: string, refId: string): Promise<ApplyOutcome> {
    return this.apply({ customerId, type: "admin_adjustment", points, referenceId: `adjust:${refId}`, relatedPaymentId: null, description: `Admin adjustment: ${reason}`.slice(0, 300) });
  }
  adminBonus(customerId: string, points: Points, reason: string, refId: string): Promise<ApplyOutcome> {
    return this.apply({ customerId, type: "promotional_bonus", points, referenceId: `bonus:${refId}`, relatedPaymentId: null, description: `Bonus: ${reason}`.slice(0, 300) });
  }

  /**
   * Inactivity expiry: if rewards.expiryDays > 0, a balance with no ledger activity for that many days expires in full.
   * (Per-point FIFO expiry is intentionally not implemented; this rule is simple to explain to customers.)
   */
  async expireInactive(): Promise<number> {
    const days = Number((await this.db.getSettings())["rewards.expiryDays"] ?? "0");
    if (!Number.isInteger(days) || days <= 0) return 0;
    const cutoff = this.now().getTime() - days * 86_400_000;
    let n = 0;
    for (const r of await this.db.listAllRewards()) {
      if (r.available <= 0) continue;
      const last = (await this.db.listLedger({ customerId: r.customerId, limit: 1 }))[0];
      if (!last || new Date(last.createdAt).getTime() > cutoff) continue;
      const out = await this.apply({ customerId: r.customerId, type: "expiration", points: -r.available, referenceId: `expire:${r.customerId}:${last.id}`, relatedPaymentId: null, description: `Points expired after ${days} days of inactivity` });
      if (out === "applied") n++;
    }
    return n;
  }
}
