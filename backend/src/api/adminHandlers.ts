import type { AdminPackageInput, PromotionInput, RewardAdminSettings, AdminSettingsInput } from "@starlink/shared";
import type { AdminService } from "../services/admin/AdminService.ts";
import type { TokenService } from "../services/auth/TokenService.ts";
import { bool, bodyObj, int, nullInt, nullIso, ok, optStr, str, type HttpReq, type HttpRes } from "./http.ts";
import { ServiceError } from "../services/errors.ts";

export const ADMIN_COOKIE = "sm_admin";
const ADMIN_TTL = 8 * 3600;

export class AdminHandlers {
  constructor(private readonly a: AdminService, private readonly tokens: TokenService) {}
  private id(r: HttpReq): string { if (!r.adminId) throw new ServiceError(401, "UNAUTHORIZED", "Sign in as admin."); return r.adminId; }
  private pkg(r: HttpReq): AdminPackageInput {
    const b = bodyObj(r);
    return { name: str(b, "name", 80), description: optStr(b, "description", 500), price: int(b, "price"), durationMinutes: int(b, "durationMinutes"), dataLimitMB: nullInt(b, "dataLimitMB"), downloadSpeedMbps: nullInt(b, "downloadSpeedMbps"), uploadSpeedMbps: nullInt(b, "uploadSpeedMbps"),
      category: optStr(b, "category", 40) || "standard", isActive: bool(b, "isActive"), isFeatured: bool(b, "isFeatured"), displayOrder: int(b, "displayOrder"), promoPriceKsh: nullInt(b, "promoPriceKsh"), promoEndsAt: nullIso(b, "promoEndsAt") };
  }
  private promo(r: HttpReq): PromotionInput {
    const b = bodyObj(r); const kind = str(b, "kind", 20);
    if (kind !== "bonus_points" && kind !== "multiplier") throw new ServiceError(400, "BAD_REQUEST", "Invalid promotion type");
    return { name: str(b, "name", 80), kind, bonusPoints: int(b, "bonusPoints"), multiplierPercent: int(b, "multiplierPercent"), isActive: bool(b, "isActive"), startsAt: nullIso(b, "startsAt"), endsAt: nullIso(b, "endsAt") };
  }

  async login(r: HttpReq): Promise<HttpRes> {
    const b = bodyObj(r); const p = await this.a.login(str(b, "email", 200), str(b, "password", 200));
    return ok(p, { cookies: [{ name: ADMIN_COOKIE, value: await this.tokens.sign(p.id, "admin", ADMIN_TTL), maxAgeSec: ADMIN_TTL }] });
  }
  async logout(): Promise<HttpRes> { return ok({}, { cookies: [{ name: ADMIN_COOKIE, clear: true }] }); }
  async me(r: HttpReq): Promise<HttpRes> { return ok(await this.a.profile(this.id(r))); }
  async overview(): Promise<HttpRes> { return ok(await this.a.overview()); }

  async packages(): Promise<HttpRes> { return ok(await this.a.listPackages()); }
  async createPackage(r: HttpReq): Promise<HttpRes> { return ok(await this.a.createPackage(this.id(r), this.pkg(r))); }
  async updatePackage(r: HttpReq): Promise<HttpRes> { return ok(await this.a.updatePackage(this.id(r), r.params["id"] ?? "", this.pkg(r))); }
  async deletePackage(r: HttpReq): Promise<HttpRes> { return ok(await this.a.deletePackage(this.id(r), r.params["id"] ?? "")); }

  async customers(r: HttpReq): Promise<HttpRes> { return ok(await this.a.customers(r.query["q"]?.trim() || null)); }
  async customer(r: HttpReq): Promise<HttpRes> { return ok(await this.a.customerDetail(r.params["id"] ?? "")); }
  async adjustPoints(r: HttpReq): Promise<HttpRes> { const b = bodyObj(r); return ok(await this.a.adjustPoints(this.id(r), r.params["id"] ?? "", int(b, "points"), str(b, "reason", 300))); }
  async disconnect(r: HttpReq): Promise<HttpRes> { await this.a.disconnectSession(this.id(r), r.params["id"] ?? ""); return ok({}); }
  async extend(r: HttpReq): Promise<HttpRes> { return ok(await this.a.extendSession(this.id(r), r.params["id"] ?? "", int(bodyObj(r), "minutes"))); }
  async retrySession(r: HttpReq): Promise<HttpRes> { await this.a.retrySession(this.id(r), r.params["id"] ?? ""); return ok({}); }
  async block(r: HttpReq): Promise<HttpRes> { const b = bodyObj(r); await this.a.blockDevice(this.id(r), str(b, "mac", 40), optStr(b, "reason", 200)); return ok({}); }
  async unblock(r: HttpReq): Promise<HttpRes> { await this.a.unblockDevice(this.id(r), r.params["mac"] ?? ""); return ok({}); }
  async blocked(): Promise<HttpRes> { return ok(await this.a.blockedDevices()); }

  async transactions(r: HttpReq): Promise<HttpRes> {
    const q = r.query; const f: Parameters<AdminService["transactions"]>[0] = {};
    // Dates arrive as YYYY-MM-DD in Africa/Nairobi; convert to UTC instants for the day boundaries.
    if (q["from"] && /^\d{4}-\d{2}-\d{2}$/.test(q["from"])) f.from = new Date(`${q["from"]}T00:00:00+03:00`).toISOString();
    if (q["to"] && /^\d{4}-\d{2}-\d{2}$/.test(q["to"])) f.to = new Date(`${q["to"]}T23:59:59.999+03:00`).toISOString();
    if (q["status"]) f.status = q["status"]; if (q["packageId"]) f.packageId = q["packageId"]; if (q["phone"]) f.phone = q["phone"]; if (q["method"]) f.method = q["method"];
    return ok(await this.a.transactions(f));
  }
  async sessions(r: HttpReq): Promise<HttpRes> {
    const sc = r.query["scope"]; const scope = sc === "expiring" || sc === "expired" || sc === "all" ? sc : "live";
    const n = Number(r.query["soon"]); const soon = Number.isInteger(n) && n >= 1 && n <= 1440 ? n : 15;
    return ok(await this.a.sessionsBoard(scope, soon));
  }
  async network(): Promise<HttpRes> { return ok(await this.a.network()); }

  async rewards(): Promise<HttpRes> { return ok(await this.a.rewardsOverview()); }
  async saveRewardSettings(r: HttpReq): Promise<HttpRes> {
    const b = bodyObj(r);
    const s: RewardAdminSettings = { earnUnitKsh: int(b, "earnUnitKsh"), redeemValueKsh: int(b, "redeemValueKsh"), minRedemptionPoints: int(b, "minRedemptionPoints"), expiryDays: int(b, "expiryDays"), promotionsEnabled: bool(b, "promotionsEnabled") };
    return ok(await this.a.saveRewardSettings(this.id(r), s));
  }
  async bonus(r: HttpReq): Promise<HttpRes> { const b = bodyObj(r); return ok(await this.a.awardBonus(this.id(r), str(b, "customerId", 80), int(b, "points"), str(b, "reason", 300))); }
  async createPromotion(r: HttpReq): Promise<HttpRes> { return ok(await this.a.savePromotion(this.id(r), null, this.promo(r))); }
  async updatePromotion(r: HttpReq): Promise<HttpRes> { return ok(await this.a.savePromotion(this.id(r), r.params["id"] ?? "", this.promo(r))); }

  async settings(): Promise<HttpRes> { return ok(await this.a.settings()); }
  async saveSettings(r: HttpReq): Promise<HttpRes> {
    const b = bodyObj(r);
    const s: AdminSettingsInput = { businessName: str(b, "businessName", 80), tagline: optStr(b, "tagline", 120), supportContact: optStr(b, "supportContact", 120), supportPhone: optStr(b, "supportPhone", 40), sessionExpiryRetrySeconds: int(b, "sessionExpiryRetrySeconds"), smsEnabled: bool(b, "smsEnabled") };
    return ok(await this.a.saveSettings(this.id(r), s));
  }
  async audit(): Promise<HttpRes> { return ok(await this.a.auditLog()); }
}
