export const CURRENCY = "KES" as const;
export const TIMEZONE = "Africa/Nairobi" as const;

/** Defaults only. Live values come from system_settings and are admin-editable. */
export const DEFAULT_REWARD_SETTINGS = {
  /** KSh spent per 1 point earned. */
  earnUnitKsh: 10,
  /** KSh of internet credit per 1 point redeemed. */
  redeemValueKsh: 1,
  /** Minimum points a customer may redeem at once. */
  minRedemptionPoints: 20,
} as const;
