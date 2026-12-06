import { normalizeKenyanPhone, type InitiatePaymentResponse, type PortalContextResponse, type PurchaseStatusResponse, type RewardsSummary, type InternetPackage } from "@starlink/shared";
import type { Db } from "../db/types.ts";
import type { PaymentService } from "../services/payments/PaymentService.ts";
import { parseStkCallback } from "../services/mpesa/callback.ts";

import { err, isObj, ok, type HttpReq, type HttpRes } from "./http.ts";
export type { HttpReq, HttpRes } from "./http.ts";

/** Constant-time string compare (no node:crypto dependency). */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export function normalizeMac(raw: string): string | null {
  const hex = raw.replace(/[^0-9a-fA-F]/g, "");
  if (hex.length !== 12) return null;
  return hex.toUpperCase().match(/.{2}/g)!.join("-");
}

/**
 * Names of the redirect parameters Omada sends. UNVERIFIED: confirm against your controller's real
 * redirect URL (Phase 5 discovery) and adjust here. First match wins.
 */
export const OMADA_PARAM_ALIASES = {
  clientMac: ["clientMac", "clientMAC"],
  apMac: ["apMac", "apMAC"],
  ssidName: ["ssidName", "ssid"],
  radioId: ["radioId"],
  site: ["site"],
} as const;
const pick = (p: Record<string, string>, keys: readonly string[]): string | null => { for (const k of keys) if (p[k]) return p[k]!; return null; };

export interface HandlerDeps {
  db: Db; payments: PaymentService; now: () => Date; newId: () => string;
  mpesaCallbackSecret: string; contextTtlMs: number;
}

export class ApiHandlers {
  constructor(private readonly d: HandlerDeps) {}

  async packages(): Promise<HttpRes> { return ok(await this.d.db.listActivePackages() satisfies InternetPackage[]); }

  async createContext(req: HttpReq): Promise<HttpRes> {
    const raw = isObj(req.body) && isObj(req.body["params"]) ? req.body["params"] : null;
    if (!raw) return err(400, "BAD_REQUEST", "Missing params");
    const params: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw).slice(0, 40)) if (typeof v === "string" && v.length <= 300) params[k] = v;

    const macRaw = pick(params, OMADA_PARAM_ALIASES.clientMac);
    const mac = macRaw ? normalizeMac(macRaw) : null;
    if (!mac) return ok({ contextId: "", hasClient: false } satisfies PortalContextResponse);

    const radio = Number(pick(params, OMADA_PARAM_ALIASES.radioId));
    const id = this.d.newId();
    await this.d.db.createContext(id, {
      clientMac: mac, apMac: pick(params, OMADA_PARAM_ALIASES.apMac), ssidName: pick(params, OMADA_PARAM_ALIASES.ssidName),
      radioId: Number.isInteger(radio) ? radio : null, site: pick(params, OMADA_PARAM_ALIASES.site), raw: params,
    }, new Date(this.d.now().getTime() + this.d.contextTtlMs).toISOString());
    return ok({ contextId: id, hasClient: true } satisfies PortalContextResponse);
  }

  async initiate(req: HttpReq): Promise<HttpRes> {
    const b = req.body;
    if (!isObj(b) || typeof b["contextId"] !== "string" || typeof b["packageId"] !== "string") return err(400, "BAD_REQUEST", "Invalid request");
    const pts = b["pointsToUse"];
    if (typeof pts !== "number" || !Number.isInteger(pts) || pts < 0 || pts > 1_000_000) return err(400, "BAD_REQUEST", "Invalid points");
    const phoneRaw = typeof b["phone"] === "string" ? b["phone"] : "";
    const phone = phoneRaw ? normalizeKenyanPhone(phoneRaw) : null;
    if (phoneRaw && !phone) return err(400, "BAD_PHONE", "Enter a valid Safaricom number.");

    const r = await this.d.payments.initiate({ contextId: b["contextId"], customerId: req.customerId, packageId: b["packageId"], phone, pointsToUse: pts });
    if (!r.ok) {
      const status = r.error === "AUTH_REQUIRED" ? 401 : r.error === "STK_FAILED" ? 502 : r.error === "DEVICE_BLOCKED" ? 403 : 400;
      return err(status, r.error, r.message);
    }
    return ok({ purchaseId: r.purchaseId, price: r.price, pointsUsed: r.pointsUsed, mpesaAmount: r.mpesaAmount, stkSent: r.stkSent } satisfies InitiatePaymentResponse);
  }

  async purchaseStatus(req: HttpReq): Promise<HttpRes> {
    const p = await this.d.db.getPurchase(req.params["id"] ?? "");
    if (!p) return err(404, "NOT_FOUND", "Purchase not found");
    const session = await this.d.db.getSessionByPurchase(p.id);
    const payment = p.paymentId ? await this.d.db.getPayment(p.paymentId) : null;

    let connection: PurchaseStatusResponse["connection"];
    if (p.status === "failed") connection = "failed";
    else if (p.status === "awaiting_payment") connection = "waiting_payment";
    else if (!session) connection = "activating";
    else if (session.status === "expired" || session.status === "expiring") connection = "expired";
    else if (session.status === "active") connection = session.expiryTime && new Date(session.expiryTime).getTime() <= this.d.now().getTime() ? "expired" : "active";
    // Paid but not authorized (including permanent controller failure): never tell the customer to pay again.
    else connection = "activating";

    const balance = p.customerId ? (await this.d.db.getRewards(p.customerId))?.available ?? 0 : null;
    return ok({
      purchaseId: p.id, packageName: p.packageName, payment: payment ? payment.status : "not_required", session: session?.status ?? "payment_confirmed",
      connection, startTime: session?.startTime ?? null, expiryTime: session?.expiryTime ?? null, pointsEarned: p.pointsEarned, pointsBalance: balance,
    } satisfies PurchaseStatusResponse);
  }

  async rewards(req: HttpReq): Promise<HttpRes> {
    if (!req.customerId) return ok(null);
    const [r, s] = await Promise.all([this.d.db.getRewards(req.customerId), this.d.db.getRewardSettings()]);
    if (!r) return ok(null);
    return ok({ available: r.available, creditValueKsh: r.available * s.redeemValueKsh, lifetimeEarned: r.lifetimeEarned, lifetimeRedeemed: r.lifetimeRedeemed, minRedemption: s.minRedemptionPoints } satisfies RewardsSummary);
  }

  /** Safaricom callback. Secret in path + shape check + stored-payment verification (see PaymentService). */
  async mpesaCallback(req: HttpReq): Promise<HttpRes> {
    if (!safeEqual(req.params["secret"] ?? "", this.d.mpesaCallbackSecret)) return err(404, "NOT_FOUND", "Not found");
    const cb = parseStkCallback(req.body);
    if (!cb) return err(400, "BAD_CALLBACK", "Malformed");
    await this.d.payments.handleCallback(cb);
    return { status: 200, body: { ResultCode: 0, ResultDesc: "Accepted" } };
  }
}
