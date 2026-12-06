const need = (k: string): string => { const v = process.env[k]; if (!v) throw new Error(`Missing required env var ${k}`); return v; };
const opt = (k: string, d: string): string => process.env[k] || d;
const flag = (k: string): boolean => process.env[k] === "true";

export function loadEnv() {
  const mpesaEnv = opt("MPESA_ENV", "sandbox");
  if (mpesaEnv !== "sandbox" && mpesaEnv !== "production") throw new Error("MPESA_ENV must be sandbox or production");
  const nodeEnv = opt("NODE_ENV", "development");
  const jwtSecret = need("JWT_SECRET");
  if (jwtSecret.length < 32) throw new Error("JWT_SECRET must be at least 32 characters (use: openssl rand -hex 32)");
  const timeUnit = opt("OMADA_TIME_UNIT", "microseconds");
  if (timeUnit !== "microseconds" && timeUnit !== "milliseconds" && timeUnit !== "seconds") throw new Error("OMADA_TIME_UNIT must be microseconds, milliseconds or seconds");
  const sameSite = opt("COOKIE_SAMESITE", "lax");
  if (sameSite !== "lax" && sameSite !== "strict" && sameSite !== "none") throw new Error("COOKIE_SAMESITE must be lax, strict or none");
  return {
    nodeEnv, production: nodeEnv === "production", port: Number(opt("PORT", "4000")),
    /** Exact origins allowed to call the API with cookies (portal + admin, comma separated). */
    allowedOrigins: need("PORTAL_ORIGIN").split(",").map((s) => s.trim()).filter(Boolean),
    jwtSecret, cookieSameSite: sameSite,
    appwrite: { endpoint: need("APPWRITE_ENDPOINT"), projectId: need("APPWRITE_PROJECT_ID"), apiKey: need("APPWRITE_API_KEY"), databaseId: need("APPWRITE_DATABASE_ID") },
    mpesa: {
      env: mpesaEnv, consumerKey: need("MPESA_CONSUMER_KEY"), consumerSecret: need("MPESA_CONSUMER_SECRET"),
      shortcode: need("MPESA_SHORTCODE"), partyB: opt("MPESA_PARTY_B", need("MPESA_SHORTCODE")), passkey: need("MPESA_PASSKEY"),
      transactionType: opt("MPESA_TRANSACTION_TYPE", "CustomerPayBillOnline") as "CustomerPayBillOnline" | "CustomerBuyGoodsOnline",
      callbackSecret: need("MPESA_CALLBACK_SECRET"), publicApiUrl: need("PUBLIC_API_URL"),
    },
    omada: process.env["OMADA_BASE_URL"] ? {
      baseUrl: need("OMADA_BASE_URL").replace(/\/+$/, ""), operatorUser: need("OMADA_OPERATOR_USER"), operatorPassword: need("OMADA_OPERATOR_PASSWORD"),
      omadacId: (opt("OMADA_ID_MODE", "auto") === "none" ? "none" : "auto") as "auto" | "none", timeUnit: timeUnit as "microseconds" | "milliseconds" | "seconds",
      controllerEnforcesExpiry: flag("OMADA_CONTROLLER_ENFORCES_EXPIRY"),
      disconnect: process.env["OMADA_DISCONNECT_PATH"] ? { method: (opt("OMADA_DISCONNECT_METHOD", "POST") === "DELETE" ? "DELETE" : "POST") as "POST" | "DELETE", path: need("OMADA_DISCONNECT_PATH"), body: process.env["OMADA_DISCONNECT_BODY"] ? (JSON.parse(need("OMADA_DISCONNECT_BODY")) as Record<string, unknown>) : null } : null,
    } : null,
    sms: { provider: opt("SMS_PROVIDER", ""), username: opt("AT_USERNAME", ""), apiKey: opt("AT_API_KEY", ""), senderId: process.env["AT_SENDER_ID"] || null, sandbox: flag("AT_SANDBOX") },
  } as const;
}
export type Env = ReturnType<typeof loadEnv>;
