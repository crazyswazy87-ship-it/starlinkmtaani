import type { Ksh, Points, RewardSettings } from "../types/index.ts";

function assertNonNegInt(n: number, label: string): void {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`${label} must be a non-negative integer`);
}

/** Points earned on the M-Pesa-paid portion only. Points-paid portions never earn. */
export function pointsEarned(mpesaAmountPaid: Ksh, s: RewardSettings): Points {
  assertNonNegInt(mpesaAmountPaid, "mpesaAmountPaid");
  if (s.earnUnitKsh <= 0) throw new RangeError("earnUnitKsh must be positive");
  return Math.floor(mpesaAmountPaid / s.earnUnitKsh);
}

export interface PaymentSplit {
  pointsUsed: Points;
  creditValue: Ksh;
  mpesaAmount: Ksh;
}

export type SplitError =
  | "INVALID_POINTS"
  | "BELOW_MINIMUM"
  | "INSUFFICIENT_BALANCE"
  | "EXCEEDS_PRICE";

export type SplitResult = { ok: true; split: PaymentSplit } | { ok: false; error: SplitError };

/**
 * Backend-side split calculation. pointsRequested of 0 means pay fully with M-Pesa.
 * A request that would cover more than the price is rejected, not silently trimmed.
 */
export function computeSplit(
  price: Ksh,
  pointsRequested: Points,
  availablePoints: Points,
  s: RewardSettings,
): SplitResult {
  if (!Number.isSafeInteger(price) || price < 0) throw new RangeError("price must be a non-negative integer");
  if (!Number.isSafeInteger(pointsRequested) || pointsRequested < 0) return { ok: false, error: "INVALID_POINTS" };
  if (pointsRequested === 0) {
    return { ok: true, split: { pointsUsed: 0, creditValue: 0, mpesaAmount: price } };
  }
  if (pointsRequested < s.minRedemptionPoints) return { ok: false, error: "BELOW_MINIMUM" };
  if (pointsRequested > availablePoints) return { ok: false, error: "INSUFFICIENT_BALANCE" };
  const creditValue = pointsRequested * s.redeemValueKsh;
  if (creditValue > price) return { ok: false, error: "EXCEEDS_PRICE" };
  return { ok: true, split: { pointsUsed: pointsRequested, creditValue, mpesaAmount: price - creditValue } };
}
