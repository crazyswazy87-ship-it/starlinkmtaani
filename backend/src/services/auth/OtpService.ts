import { constantTimeEqual, fromB64Url, hmac, randomCode, toB64Url } from "./crypto.ts";
import type { Db, UserRecord } from "../../db/types.ts";
import type { SmsPort } from "../sms/SmsPort.ts";

export type OtpRequestResult = { ok: true; retryAfterSeconds: number } | { ok: false; code: "COOLDOWN" | "SMS_FAILED"; retryAfterSeconds?: number };
export type OtpVerifyResult = { ok: true; user: UserRecord } | { ok: false; code: "INVALID" | "EXPIRED" | "TOO_MANY_ATTEMPTS" | "BLOCKED" };

const TTL_MS = 5 * 60_000, COOLDOWN_MS = 30_000, MAX_ATTEMPTS = 5;

export class OtpService {
  constructor(private readonly d: { db: Db; sms: SmsPort; secret: string; now: () => Date; newId: () => string }) {}
  private hashCode = async (phone: string, code: string) => toB64Url(await hmac(this.d.secret, `otp:${phone}:${code}`));

  async request(phone: string): Promise<OtpRequestResult> {
    const { db, now } = this.d;
    const last = await db.getLatestOtp(phone);
    if (last) {
      const wait = COOLDOWN_MS - (now().getTime() - new Date(last.createdAt).getTime());
      if (wait > 0) return { ok: false, code: "COOLDOWN", retryAfterSeconds: Math.ceil(wait / 1000) };
    }
    const code = randomCode(6);
    await db.createOtp({ id: this.d.newId(), phone, codeHash: await this.hashCode(phone, code), expiresAt: new Date(now().getTime() + TTL_MS).toISOString(), attempts: 0, consumed: false, createdAt: now().toISOString() });
    const sent = await this.d.sms.send(phone, `Your STARLINK MTAANI code is ${code}. It expires in 5 minutes. Never share it.`);
    return sent ? { ok: true, retryAfterSeconds: COOLDOWN_MS / 1000 } : { ok: false, code: "SMS_FAILED" };
  }

  async verify(phone: string, code: string): Promise<OtpVerifyResult> {
    const { db, now } = this.d;
    const otp = await db.getLatestOtp(phone);
    if (!otp || otp.consumed) return { ok: false, code: "INVALID" };
    if (new Date(otp.expiresAt).getTime() <= now().getTime()) return { ok: false, code: "EXPIRED" };
    // Count the attempt first (atomic) so parallel guesses cannot exceed the limit.
    const counted = await db.casOtp(otp.id, (o) => !o.consumed && o.attempts < MAX_ATTEMPTS, { attempts: otp.attempts + 1 });
    if (!counted) return { ok: false, code: "TOO_MANY_ATTEMPTS" };
    const good = constantTimeEqual(fromB64Url(await this.hashCode(phone, code)), fromB64Url(otp.codeHash));
    if (!good) return { ok: false, code: "INVALID" };
    const used = await db.casOtp(otp.id, (o) => !o.consumed, { consumed: true });
    if (!used) return { ok: false, code: "INVALID" }; // another request consumed it first
    let user = await db.getUserByPhone(phone);
    if (!user) user = await db.createUser({ id: this.d.newId(), name: null, phone, email: null, role: "customer", accountStatus: "active", passwordHash: null, createdAt: now().toISOString() });
    if (user.accountStatus === "blocked") return { ok: false, code: "BLOCKED" };
    return { ok: true, user };
  }
}
