/**
 * Declarative Appwrite schema. Money = integer KES, points = integer, timestamps = ISO strings (UTC).
 * Every collection is server-only: no client read/write permissions. All access goes via the backend API.
 * The unique indexes below are what make payment/points idempotency real. Do not remove them.
 */
export type AttrType = "string" | "integer" | "boolean";
export interface Attr { key: string; type: AttrType; size?: number; required?: boolean; array?: boolean; default?: string | number | boolean | null }
export interface Index { key: string; type: "key" | "unique" | "fulltext"; attributes: string[]; orders?: Array<"ASC" | "DESC"> }
export interface CollectionDef { id: string; name: string; attributes: Attr[]; indexes: Index[] }

const s = (key: string, size = 64, required = true): Attr => ({ key, type: "string", size, required });
const so = (key: string, size = 64): Attr => ({ key, type: "string", size, required: false });
const i = (key: string, required = true): Attr => ({ key, type: "integer", required });
const io = (key: string): Attr => ({ key, type: "integer", required: false });
const b = (key: string, def: boolean): Attr => ({ key, type: "boolean", required: false, default: def });

export const COLLECTIONS: CollectionDef[] = [
  { id: "users", name: "users",
    attributes: [so("name", 128), so("phoneNumber", 20), so("email", 255), s("role", 16), s("accountStatus", 16), so("passwordHash", 255), s("createdAt", 32)],
    indexes: [{ key: "uniq_phone", type: "unique", attributes: ["phoneNumber"] }, { key: "uniq_email", type: "unique", attributes: ["email"] }, { key: "idx_role", type: "key", attributes: ["role"] }] },
  { id: "packages", name: "packages",
    attributes: [s("name", 80), so("description", 500), i("price"), i("durationMinutes"), io("dataLimitMB"), io("downloadSpeedMbps"), io("uploadSpeedMbps"),
      s("category", 40), b("isActive", true), b("isFeatured", false), i("displayOrder"), io("promoPriceKsh"), so("promoEndsAt", 32), s("createdAt", 32)],
    indexes: [{ key: "idx_active_order", type: "key", attributes: ["isActive", "displayOrder"] }] },
  { id: "portal_contexts", name: "portal_contexts",
    attributes: [s("clientMac", 17), so("apMac", 17), so("ssidName", 64), io("radioId"), so("site", 64), s("rawParams", 4000), s("expiresAt", 32), s("createdAt", 32)],
    indexes: [{ key: "idx_expires", type: "key", attributes: ["expiresAt"] }, { key: "idx_mac", type: "key", attributes: ["clientMac"] }] },
  { id: "purchases", name: "purchases",
    attributes: [s("contextId"), so("customerId"), so("phone", 20), s("packageId"), s("packageName", 80), i("price"), i("durationMinutes"), io("downloadSpeedMbps"),
      io("uploadSpeedMbps"), io("dataLimitMB"), i("pointsUsed"), i("mpesaAmount"), so("paymentId"), s("status", 24), i("pointsEarned"), s("createdAt", 32)],
    indexes: [{ key: "idx_customer", type: "key", attributes: ["customerId"] }, { key: "idx_status_created", type: "key", attributes: ["status", "createdAt"] }] },
  { id: "payments", name: "payments",
    attributes: [s("purchaseId"), so("customerId"), s("phoneNumber", 20), i("amount"), s("paymentMethod", 16), s("packageId"), so("checkoutRequestId", 80), so("merchantRequestId", 80),
      so("mpesaReceiptNumber", 20), s("transactionStatus", 32), so("callbackReference", 80), so("failureReason", 300), s("createdAt", 32), so("verifiedAt", 32)],
    indexes: [
      { key: "uniq_checkout", type: "unique", attributes: ["checkoutRequestId"] },
      { key: "uniq_receipt", type: "unique", attributes: ["mpesaReceiptNumber"] },
      { key: "idx_purchase", type: "key", attributes: ["purchaseId"] },
      { key: "idx_status_created", type: "key", attributes: ["transactionStatus", "createdAt"] },
      { key: "idx_customer", type: "key", attributes: ["customerId"] }] },
  { id: "wifi_sessions", name: "wifi_sessions",
    attributes: [s("purchaseId"), so("customerId"), so("phoneNumber", 20), s("clientMac", 17), so("clientIp", 45), so("omadaClientId", 64), so("accessPointId", 64), so("ssid", 64),
      s("packageId"), so("paymentId"), so("redemptionId"), io("durationMinutes"), io("downloadSpeedMbps"), io("uploadSpeedMbps"), io("dataLimitMB"),
      so("startTime", 32), so("expiryTime", 32), s("status", 24), s("authorizationStatus", 16), i("attempts"), so("lastError", 300), so("lastAttemptAt", 32), i("version")],
    indexes: [
      { key: "uniq_purchase", type: "unique", attributes: ["purchaseId"] },
      { key: "idx_status_expiry", type: "key", attributes: ["status", "expiryTime"] },
      { key: "idx_mac", type: "key", attributes: ["clientMac"] },
      { key: "idx_customer", type: "key", attributes: ["customerId"] }] },
  { id: "customer_rewards", name: "customer_rewards",
    attributes: [s("customerId"), i("availablePoints"), i("lifetimePointsEarned"), i("lifetimePointsRedeemed"), i("version"), s("updatedAt", 32)],
    indexes: [{ key: "uniq_customer", type: "unique", attributes: ["customerId"] }, { key: "idx_available", type: "key", attributes: ["availablePoints"], orders: ["DESC"] }] },
  { id: "points_transactions", name: "points_transactions",
    attributes: [s("customerId"), s("transactionType", 24), i("pointsAmount"), i("previousBalance"), i("newBalance"), s("referenceId", 120), so("relatedPaymentId"), so("description", 300), s("createdAt", 32)],
    indexes: [{ key: "uniq_reference", type: "unique", attributes: ["referenceId"] }, { key: "idx_customer_created", type: "key", attributes: ["customerId", "createdAt"] }] },
  { id: "redemptions", name: "redemptions",
    attributes: [s("customerId"), s("packageId"), i("pointsUsed"), i("creditValue"), i("mpesaAmount"), s("redemptionStatus", 24), so("sessionId"), s("createdAt", 32)],
    indexes: [{ key: "idx_customer", type: "key", attributes: ["customerId"] }] },
  { id: "promotions", name: "promotions",
    attributes: [s("name", 80), s("kind", 24), i("bonusPoints"), i("multiplierPercent"), b("isActive", false), so("startsAt", 32), so("endsAt", 32)],
    indexes: [{ key: "idx_active", type: "key", attributes: ["isActive"] }] },
  { id: "notifications", name: "notifications",
    attributes: [s("customerId"), s("kind", 32), s("message", 300), b("read", false), s("createdAt", 32)],
    indexes: [{ key: "idx_customer_created", type: "key", attributes: ["customerId", "createdAt"] }] },
  { id: "otp_challenges", name: "otp_challenges",
    attributes: [s("phoneNumber", 20), s("codeHash", 128), s("expiresAt", 32), i("attempts"), b("consumed", false), s("createdAt", 32)],
    indexes: [{ key: "idx_phone_created", type: "key", attributes: ["phoneNumber", "createdAt"] }] },
  { id: "blocked_devices", name: "blocked_devices",
    attributes: [s("clientMac", 17), so("reason", 200), s("createdAt", 32)],
    indexes: [{ key: "uniq_mac", type: "unique", attributes: ["clientMac"] }] },
  { id: "network_controllers", name: "network_controllers",
    attributes: [s("controllerName", 80), s("controllerType", 32), so("controllerVersion", 32), s("endpoint", 255), so("siteId", 64), s("connectionStatus", 24)],
    indexes: [] },
  { id: "network_devices", name: "network_devices",
    attributes: [s("deviceName", 80), s("deviceType", 32), s("macAddress", 17), so("siteId", 64), so("controllerId", 64), s("status", 24)],
    indexes: [{ key: "uniq_mac", type: "unique", attributes: ["macAddress"] }] },
  { id: "system_settings", name: "system_settings",
    attributes: [s("settingName", 80), s("settingValue", 2000), s("updatedAt", 32)],
    indexes: [{ key: "uniq_name", type: "unique", attributes: ["settingName"] }] },
  { id: "audit_logs", name: "audit_logs",
    attributes: [s("actorId"), s("action", 80), s("entityType", 40), s("entityId", 80), so("details", 2000), s("timestamp", 32)],
    indexes: [{ key: "idx_entity", type: "key", attributes: ["entityType", "entityId"] }, { key: "idx_ts", type: "key", attributes: ["timestamp"], orders: ["DESC"] }] },
];

/** Seed values for system_settings. Admin edits these at runtime. Contains no secrets. */
export const DEFAULT_SETTINGS: Record<string, string> = {
  "rewards.earnUnitKsh": "10",
  "rewards.redeemValueKsh": "1",
  "rewards.minRedemptionPoints": "20",
  "rewards.expiryDays": "0",
  "rewards.promotionsEnabled": "false",
  "business.name": "STARLINK MTAANI",
  "business.supportContact": "",
  "sessions.expiryRetryAfterSeconds": "30",
  "business.tagline": "Your Wi-Fi. Your Time. Your Connection.",
  "business.supportPhone": "",
  "notifications.smsEnabled": "false",
};

/** Appwrite document ids allow [a-zA-Z0-9_] up to 36 chars. Settings use their name as a stable id. */
export const settingDocId = (name: string): string => name.replace(/[^a-zA-Z0-9_]/g, "_").slice(0, 36);
