
/**
 * STARLINK MTAANI
 * Centralized environment configuration.
 *
 * Loads the ROOT .env file and validates all backend configuration.
 * Secrets are never logged or exposed.
 */

import dotenv from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// --------------------------------------------------
// Load root-level .env
// Location: starlink-mtaani/.env
// This file: backend/src/config/env.ts
// --------------------------------------------------

const currentDir = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(currentDir, "../../../.env");

const envResult = dotenv.config({
  path: envPath,
  quiet: true,
});

if (envResult.error) {
  throw new Error(
    `Unable to load root .env file. Expected location: ${envPath}. ${envResult.error.message}`
  );
}

// --------------------------------------------------
// Types
// --------------------------------------------------

type MpesaEnvironment = "sandbox" | "production";
type NodeEnvironment = "development" | "test" | "production";
type CookieSameSite = "lax" | "strict" | "none";

type MpesaTransactionType =
  | "CustomerPayBillOnline"
  | "CustomerBuyGoodsOnline";

type OmadaTimeUnit =
  | "microseconds"
  | "milliseconds"
  | "seconds";

type SmsProvider = "" | "console" | "africastalking";

// --------------------------------------------------
// Environment helpers
// --------------------------------------------------

const need = (key: string): string => {
  const value = process.env[key]?.trim();

  if (!value) {
    throw new Error(
      `Missing required environment variable: ${key}`
    );
  }

  return value;
};

const opt = (key: string, fallback = ""): string => {
  return process.env[key]?.trim() || fallback;
};

const enumValue = <T extends string>(
  key: string,
  fallback: T,
  allowed: readonly T[]
): T => {
  const value = opt(key, fallback);

  if (!allowed.includes(value as T)) {
    throw new Error(
      `${key} must be one of: ${allowed.join(", ")}`
    );
  }

  return value as T;
};

const flag = (
  key: string,
  fallback = false
): boolean => {
  const value = process.env[key]?.trim().toLowerCase();

  if (!value) return fallback;
  if (value === "true") return true;
  if (value === "false") return false;

  throw new Error(`${key} must be true or false.`);
};

const portValue = (): number => {
  const raw = opt("PORT", "4000");

  if (!/^\d+$/.test(raw)) {
    throw new Error("PORT must be a valid integer.");
  }

  const port = Number(raw);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be between 1 and 65535.");
  }

  return port;
};

// --------------------------------------------------
// URL validation
// --------------------------------------------------

const urlValue = (
  key: string,
  httpsOnly = false
): string => {
  const raw = need(key);

  let parsed: URL;

  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`${key} must be a valid URL.`);
  }

  if (
    parsed.protocol !== "https:" &&
    parsed.protocol !== "http:"
  ) {
    throw new Error(`${key} must use HTTP or HTTPS.`);
  }

  if (httpsOnly && parsed.protocol !== "https:") {
    throw new Error(`${key} must use HTTPS.`);
  }

  if (parsed.username || parsed.password) {
    throw new Error(
      `${key} must not contain embedded credentials.`
    );
  }

  return parsed.toString().replace(/\/+$/, "");
};

// --------------------------------------------------
// CORS origins
// --------------------------------------------------

const parseOrigins = (): string[] => {
  const origins = need("PORTAL_ORIGIN")
    .split(",")
    .map(value => value.trim())
    .filter(Boolean);

  if (!origins.length) {
    throw new Error(
      "PORTAL_ORIGIN must contain at least one origin."
    );
  }

  const normalized = origins.map(origin => {
    let parsed: URL;

    try {
      parsed = new URL(origin);
    } catch {
      throw new Error(
        `Invalid PORTAL_ORIGIN: ${origin}`
      );
    }

    if (
      parsed.protocol !== "http:" &&
      parsed.protocol !== "https:"
    ) {
      throw new Error(
        `Invalid origin protocol: ${origin}`
      );
    }

    if (
      parsed.pathname !== "/" ||
      parsed.search ||
      parsed.hash ||
      parsed.username ||
      parsed.password
    ) {
      throw new Error(
        `PORTAL_ORIGIN must contain only an origin: ${origin}`
      );
    }

    return parsed.origin;
  });

  return [...new Set(normalized)];
};

// --------------------------------------------------
// JSON validation
// --------------------------------------------------

const jsonObject = (
  key: string
): Record<string, unknown> | null => {
  const raw = process.env[key]?.trim();

  if (!raw) return null;

  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`${key} must contain valid JSON.`);
  }

  if (
    typeof parsed !== "object" ||
    parsed === null ||
    Array.isArray(parsed)
  ) {
    throw new Error(`${key} must contain a JSON object.`);
  }

  return parsed as Record<string, unknown>;
};

// --------------------------------------------------
// Main configuration
// --------------------------------------------------

export function loadEnv() {

  const nodeEnv = enumValue<NodeEnvironment>(
    "NODE_ENV",
    "development",
    ["development", "test", "production"]
  );

  const production = nodeEnv === "production";

  const mpesaEnv = enumValue<MpesaEnvironment>(
    "MPESA_ENV",
    "sandbox",
    ["sandbox", "production"]
  );

  const sameSite = enumValue<CookieSameSite>(
    "COOKIE_SAMESITE",
    "lax",
    ["lax", "strict", "none"]
  );

  if (production && sameSite === "none") {
    // SameSite=None cookies require HTTPS.
    // The server must also set secure: true.
  }

  if (!production && sameSite === "none") {
    throw new Error(
      "COOKIE_SAMESITE=none is not allowed in development."
    );
  }

  // ------------------------------------------------
  // Authentication
  // ------------------------------------------------

  const jwtSecret = need("JWT_SECRET");

  if (jwtSecret.length < 32) {
    throw new Error(
      "JWT_SECRET must contain at least 32 characters."
    );
  }

  // ------------------------------------------------
  // Origins
  // ------------------------------------------------

  const allowedOrigins = parseOrigins();

  // ------------------------------------------------
  // Appwrite
  // ------------------------------------------------

  const appwrite = {
    endpoint: urlValue(
      "APPWRITE_ENDPOINT",
      production
    ),
    projectId: need("APPWRITE_PROJECT_ID"),
    apiKey: need("APPWRITE_API_KEY"),
    databaseId: need("APPWRITE_DATABASE_ID"),
  };

  // ------------------------------------------------
  // M-Pesa / Daraja
  // ------------------------------------------------

  const mpesaTransactionType =
    enumValue<MpesaTransactionType>(
      "MPESA_TRANSACTION_TYPE",
      "CustomerPayBillOnline",
      [
        "CustomerPayBillOnline",
        "CustomerBuyGoodsOnline",
      ]
    );

  const shortcode = need("MPESA_SHORTCODE");

  const mpesa = {
    env: mpesaEnv,

    consumerKey: need("MPESA_CONSUMER_KEY"),
    consumerSecret: need("MPESA_CONSUMER_SECRET"),

    shortcode,

    // Avoid eagerly evaluating a missing fallback.
    partyB: opt("MPESA_PARTY_B") || shortcode,

    passkey: need("MPESA_PASSKEY"),

    transactionType: mpesaTransactionType,

    callbackSecret: need("MPESA_CALLBACK_SECRET"),

    publicApiUrl: urlValue(
      "PUBLIC_API_URL",
      production
    ),
  };

  if (mpesa.callbackSecret.length < 32) {
    throw new Error(
      "MPESA_CALLBACK_SECRET must contain at least 32 characters."
    );
  }

  // ------------------------------------------------
  // Omada controller
  // ------------------------------------------------

  const timeUnit = enumValue<OmadaTimeUnit>(
    "OMADA_TIME_UNIT",
    "microseconds",
    [
      "microseconds",
      "milliseconds",
      "seconds",
    ]
  );

  const omadaIdMode = enumValue<"auto" | "none">(
    "OMADA_ID_MODE",
    "auto",
    ["auto", "none"]
  );

  const omadaBaseUrl = opt("OMADA_BASE_URL");

  const omada = omadaBaseUrl
    ? {
        baseUrl: (() => {
          let parsed: URL;

          try {
            parsed = new URL(omadaBaseUrl);
          } catch {
            throw new Error(
              "OMADA_BASE_URL must be a valid URL."
            );
          }

          if (
            parsed.protocol !== "http:" &&
            parsed.protocol !== "https:"
          ) {
            throw new Error(
              "OMADA_BASE_URL must use HTTP or HTTPS."
            );
          }

          if (
            production &&
            parsed.protocol !== "https:"
          ) {
            throw new Error(
              "OMADA_BASE_URL must use HTTPS in production."
            );
          }

          if (parsed.username || parsed.password) {
            throw new Error(
              "OMADA_BASE_URL must not contain credentials."
            );
          }

          return parsed.toString().replace(/\/+$/, "");
        })(),

        operatorUser: need("OMADA_OPERATOR_USER"),

        operatorPassword: need("OMADA_OPERATOR_PASSWORD"),

        omadacId: omadaIdMode,

        timeUnit,

        controllerEnforcesExpiry: flag(
          "OMADA_CONTROLLER_ENFORCES_EXPIRY"
        ),

        disconnect: opt("OMADA_DISCONNECT_PATH")
          ? {
              method: enumValue<"POST" | "DELETE">(
                "OMADA_DISCONNECT_METHOD",
                "POST",
                ["POST", "DELETE"]
              ),

              path: need("OMADA_DISCONNECT_PATH"),

              body: jsonObject(
                "OMADA_DISCONNECT_BODY"
              ),
            }
          : null,
      }
    : null;

  // ------------------------------------------------
  // SMS provider
  // ------------------------------------------------

  const smsProvider = enumValue<SmsProvider>(
    "SMS_PROVIDER",
    "",
    ["", "console", "africastalking"]
  );

  const sms = {
    provider: smsProvider,

    username: opt("AT_USERNAME"),

    apiKey: opt("AT_API_KEY"),

    senderId: opt("AT_SENDER_ID") || null,

    sandbox: flag("AT_SANDBOX"),
  };

  if (sms.provider === "africastalking") {
    if (!sms.username || !sms.apiKey) {
      throw new Error(
        "AT_USERNAME and AT_API_KEY are required for Africa's Talking."
      );
    }
  }

  if (production && sms.provider === "console") {
    throw new Error(
      "SMS_PROVIDER=console is prohibited in production."
    );
  }

  // ------------------------------------------------
  // Return validated configuration
  // ------------------------------------------------

  return {
    nodeEnv,
    production,

    port: portValue(),

    allowedOrigins,

    jwtSecret,

    cookieSameSite: sameSite,

    appwrite,

    mpesa,

    omada,

    sms,
  } as const;
}

export type Env = ReturnType<typeof loadEnv>;
