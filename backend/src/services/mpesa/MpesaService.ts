import type { MpesaPort, StkPushResult, StkQueryResult } from "./MpesaPort.ts";

export interface MpesaConfig {
  env: "sandbox" | "production";
  consumerKey: string;
  consumerSecret: string;
  shortcode: string;
  /** Paybill => CustomerPayBillOnline, Till => CustomerBuyGoodsOnline. Confirm with Safaricom for your shortcode. */
  transactionType: "CustomerPayBillOnline" | "CustomerBuyGoodsOnline";
  /** For tills, PartyB is the till number, which can differ from the shortcode used for the password. */
  partyB: string;
  passkey: string;
  callbackUrl: string;
}

type FetchFn = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) =>
  Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const HOSTS = { sandbox: "https://sandbox.safaricom.co.ke", production: "https://api.safaricom.co.ke" } as const;
const pad = (n: number) => String(n).padStart(2, "0");

/** Daraja timestamp YYYYMMDDHHmmss in East Africa Time (UTC+3, no DST). */
export function darajaTimestamp(d: Date): string {
  const t = new Date(d.getTime() + 3 * 3600_000);
  return `${t.getUTCFullYear()}${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}${pad(t.getUTCHours())}${pad(t.getUTCMinutes())}${pad(t.getUTCSeconds())}`;
}
const b64 = (s: string) => btoa(s);
const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});

export class MpesaService implements MpesaPort {
  private token: { value: string; expiresAt: number } | null = null;
  constructor(private readonly cfg: MpesaConfig, private readonly doFetch: FetchFn, private readonly now: () => Date = () => new Date()) {}

  private async getToken(): Promise<string> {
    if (this.token && this.token.expiresAt > this.now().getTime() + 30_000) return this.token.value;
    const res = await this.doFetch(`${HOSTS[this.cfg.env]}/oauth/v1/generate?grant_type=client_credentials`, {
      headers: { Authorization: `Basic ${b64(`${this.cfg.consumerKey}:${this.cfg.consumerSecret}`)}` },
    });
    const j = rec(await res.json().catch(() => null));
    if (!res.ok || typeof j["access_token"] !== "string") throw new Error(`Daraja auth failed (${res.status})`);
    const ttl = Number(j["expires_in"]);
    this.token = { value: j["access_token"], expiresAt: this.now().getTime() + (Number.isFinite(ttl) ? ttl : 3000) * 1000 };
    return this.token.value;
  }

  async stkPush(r: { phone: string; amount: number; accountReference: string; description: string }): Promise<StkPushResult> {
    if (!Number.isInteger(r.amount) || r.amount < 1) return { ok: false, message: "Invalid amount" };
    try {
      const token = await this.getToken();
      const ts = darajaTimestamp(this.now());
      const res = await this.doFetch(`${HOSTS[this.cfg.env]}/mpesa/stkpush/v1/processrequest`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          BusinessShortCode: this.cfg.shortcode,
          Password: b64(`${this.cfg.shortcode}${this.cfg.passkey}${ts}`),
          Timestamp: ts,
          TransactionType: this.cfg.transactionType,
          Amount: r.amount,
          PartyA: r.phone,
          PartyB: this.cfg.partyB,
          PhoneNumber: r.phone,
          CallBackURL: this.cfg.callbackUrl,
          AccountReference: r.accountReference,
          TransactionDesc: r.description,
        }),
      });
      const j = rec(await res.json().catch(() => null));
      if (res.ok && j["ResponseCode"] === "0" && typeof j["CheckoutRequestID"] === "string" && typeof j["MerchantRequestID"] === "string")
        return { ok: true, checkoutRequestId: j["CheckoutRequestID"], merchantRequestId: j["MerchantRequestID"] };
      return { ok: false, message: String(j["errorMessage"] ?? j["ResponseDescription"] ?? `HTTP ${res.status}`) };
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : "STK push failed" };
    }
  }

  /** Asks Daraja for the final state of an STK request. Used for reconciliation when no callback arrived. */
  async stkQuery(checkoutRequestId: string): Promise<StkQueryResult> {
    try {
      const token = await this.getToken();
      const ts = darajaTimestamp(this.now());
      const res = await this.doFetch(`${HOSTS[this.cfg.env]}/mpesa/stkpushquery/v1/query`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ BusinessShortCode: this.cfg.shortcode, Password: b64(`${this.cfg.shortcode}${this.cfg.passkey}${ts}`), Timestamp: ts, CheckoutRequestID: checkoutRequestId }),
      });
      const j = rec(await res.json().catch(() => null));
      const code = Number(j["ResultCode"]);
      if (res.ok && j["ResultCode"] !== undefined && Number.isInteger(code)) return { ok: true, resultCode: code, resultDesc: String(j["ResultDesc"] ?? "") };
      return { ok: false, message: String(j["errorMessage"] ?? `HTTP ${res.status}`) };
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : "STK query failed" };
    }
  }
}
