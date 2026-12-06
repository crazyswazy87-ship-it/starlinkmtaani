import { normalizeKenyanPhone, type AccountSummary, type Branding, type CustomerProfile, type NotificationItem, type OtpRequestResponse, type PointsHistoryItem, type ReconnectResponse, type RewardsSummary } from "@starlink/shared";
import type { Db } from "../db/types.ts";
import type { OtpService } from "../services/auth/OtpService.ts";
import type { TokenService } from "../services/auth/TokenService.ts";
import type { SessionService } from "../services/sessions/SessionService.ts";
import type { AdminService } from "../services/admin/AdminService.ts";
import { ServiceError } from "../services/errors.ts";
import { bodyObj, err, ok, str, type HttpReq, type HttpRes } from "./http.ts";

export const CUSTOMER_COOKIE = "sm_session";
const CUSTOMER_TTL = 30 * 86_400;

export class AccountHandlers {
  constructor(private readonly d: { db: Db; otp: OtpService; tokens: TokenService; sessions: SessionService; admin: AdminService }) {}

  private need(r: HttpReq): string { if (!r.customerId) throw new ServiceError(401, "UNAUTHORIZED", "Please sign in."); return r.customerId; }
  private profile = (u: { id: string; phone: string | null; name: string | null }): CustomerProfile => ({ id: u.id, phone: u.phone ?? "", name: u.name });

  async otpRequest(r: HttpReq): Promise<HttpRes> {
    const phone = normalizeKenyanPhone(str(bodyObj(r), "phone", 20));
    if (!phone) return err(400, "BAD_PHONE", "Enter a valid Safaricom number.");
    const out = await this.d.otp.request(phone);
    if (!out.ok) return out.code === "COOLDOWN" ? err(429, "COOLDOWN", `Please wait ${out.retryAfterSeconds ?? 30} seconds before asking for another code.`) : err(502, "SMS_FAILED", "We couldn't send the code. Please try again.");
    return ok({ sent: true, retryAfterSeconds: out.retryAfterSeconds } satisfies OtpRequestResponse);
  }

  async otpVerify(r: HttpReq): Promise<HttpRes> {
    const b = bodyObj(r); const phone = normalizeKenyanPhone(str(b, "phone", 20)); const code = str(b, "code", 10);
    if (!phone || !/^\d{6}$/.test(code)) return err(400, "INVALID", "That code is incorrect.");
    const out = await this.d.otp.verify(phone, code);
    if (!out.ok) {
      const map = { INVALID: [400, "That code is incorrect."], EXPIRED: [400, "That code has expired. Request a new one."], TOO_MANY_ATTEMPTS: [429, "Too many attempts. Request a new code."], BLOCKED: [403, "This account can't sign in. Please contact support."] } as const;
      const [status, msg] = map[out.code]; return err(status, out.code, msg);
    }
    const token = await this.d.tokens.sign(out.user.id, "customer", CUSTOMER_TTL);
    return ok(this.profile(out.user), { cookies: [{ name: CUSTOMER_COOKIE, value: token, maxAgeSec: CUSTOMER_TTL }] });
  }

  async logout(): Promise<HttpRes> { return ok({}, { cookies: [{ name: CUSTOMER_COOKIE, clear: true }] }); }

  async me(r: HttpReq): Promise<HttpRes> {
    if (!r.customerId) return ok(null);
    const u = await this.d.db.getUser(r.customerId);
    return ok(u && u.role === "customer" ? this.profile(u) : null);
  }
  async updateMe(r: HttpReq): Promise<HttpRes> {
    const id = this.need(r); const name = str(bodyObj(r), "name", 60).trim();
    if (!name) return err(400, "BAD_REQUEST", "Name can't be empty.");
    await this.d.db.updateUser(id, { name }); const u = await this.d.db.getUser(id);
    return ok(u ? this.profile(u) : null);
  }

  async account(r: HttpReq): Promise<HttpRes> {
    const id = this.need(r); const { db } = this.d;
    const u = await db.getUser(id); if (!u) throw new ServiceError(401, "UNAUTHORIZED", "Please sign in.");
    const [rw, settings, purchases, sessions] = await Promise.all([db.getRewards(id), db.getRewardSettings(), db.listPurchases({ customerId: id }), db.listSessions({ customerId: id })]);
    const rewards: RewardsSummary | null = rw ? { available: rw.available, creditValueKsh: rw.available * settings.redeemValueKsh, lifetimeEarned: rw.lifetimeEarned, lifetimeRedeemed: rw.lifetimeRedeemed, minRedemption: settings.minRedemptionPoints } : null;
    return ok({ profile: this.profile(u), rewards, purchases: await this.d.admin.historyItems(purchases.slice(0, 50)), sessions: await this.d.admin.sessionItems(sessions) } satisfies AccountSummary);
  }

  /** Own purchases only: the customer id comes from the signed cookie, never from the request. */
  async receipts(r: HttpReq): Promise<HttpRes> { return ok(await this.d.admin.receipts(this.need(r))); }

  async rewardsHistory(r: HttpReq): Promise<HttpRes> {
    const rows = await this.d.db.listLedger({ customerId: this.need(r), limit: 100 });
    return ok(rows.map((l): PointsHistoryItem => ({ id: l.id, type: l.type, points: l.points, previousBalance: l.previousBalance, newBalance: l.newBalance, description: l.description, createdAt: l.createdAt })));
  }

  async reconnect(r: HttpReq): Promise<HttpRes> {
    const id = this.need(r); const contextId = str(bodyObj(r), "contextId", 80);
    const out = await this.d.sessions.reconnect(id, contextId);
    return ok((out.ok ? { reconnected: true, purchaseId: out.purchaseId } : { reconnected: false, reason: out.reason }) satisfies ReconnectResponse);
  }

  async notifications(r: HttpReq): Promise<HttpRes> {
    const rows = await this.d.db.listNotifications(this.need(r), 30);
    return ok(rows.map((n): NotificationItem => ({ id: n.id, kind: n.kind, message: n.message, read: n.read, createdAt: n.createdAt })));
  }
  async markRead(r: HttpReq): Promise<HttpRes> { await this.d.db.markNotificationsRead(this.need(r)); return ok({}); }

  async branding(): Promise<HttpRes> {
    const m = await this.d.db.getSettings();
    return ok({ businessName: m["business.name"] ?? "STARLINK MTAANI", supportContact: m["business.supportContact"] ?? "", supportPhone: m["business.supportPhone"] ?? "", tagline: m["business.tagline"] ?? "Your Wi-Fi. Your Time. Your Connection." } satisfies Branding);
  }
}
