import type { PaymentStatus } from "@starlink/shared";

const allowed: Record<PaymentStatus, readonly PaymentStatus[]> = {
  pending: ["initiated", "failed", "expired"],
  initiated: ["successful", "failed", "cancelled", "expired", "reconciliation_required"],
  reconciliation_required: ["successful", "failed", "expired"],
  successful: [],
  failed: [],
  cancelled: [],
  expired: ["reconciliation_required"], // late callback may still arrive; must be reconciled, not ignored
};

export function canTransition(from: PaymentStatus, to: PaymentStatus): boolean {
  return allowed[from].includes(to);
}
