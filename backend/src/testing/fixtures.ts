import type { InternetPackage } from "@starlink/shared";
import { MemoryDb } from "./memoryDb.ts";
import { PaymentService } from "../services/payments/PaymentService.ts";
import { RewardsService } from "../services/rewards/RewardsService.ts";
import { SessionService } from "../services/sessions/SessionService.ts";
import type { MpesaPort, StkPushResult, StkQueryResult } from "../services/mpesa/MpesaPort.ts";
import type { OmadaPort, OmadaResult } from "../services/omada/OmadaPort.ts";
import type { ParsedStkCallback } from "../services/mpesa/callback.ts";

export const pkg = (price: number, mins = 60, over: Partial<InternetPackage> = {}): InternetPackage => ({
  id: `pkg${price}`, name: `Pkg ${price}`, description: "", price, durationMinutes: mins, dataLimitMB: null,
  downloadSpeedMbps: null, uploadSpeedMbps: null, category: "test", isActive: true, isFeatured: false, displayOrder: 0, promoPriceKsh: null, promoEndsAt: null, ...over,
});

export class FakeMpesa implements MpesaPort {
  calls: Array<{ phone: string; amount: number }> = [];
  next: StkPushResult | null = null;
  n = 0;
  queryResult: StkQueryResult = { ok: false, message: "processing" };
  async stkQuery(): Promise<StkQueryResult> { return this.queryResult; }
  async stkPush(r: { phone: string; amount: number }): Promise<StkPushResult> {
    this.calls.push({ phone: r.phone, amount: r.amount });
    this.n++;
    return this.next ?? { ok: true, checkoutRequestId: `ws_CO_${this.n}`, merchantRequestId: `mr_${this.n}` };
  }
}

export class FakeOmada implements OmadaPort {
  caps = { adapter: "fake", configured: true, canDisconnect: true, controllerEnforcesExpiry: false };
  describe() { return this.caps; }
  authorized: string[] = []; disconnected: string[] = [];
  authResult: OmadaResult<unknown> | null = null; disconnectResult: OmadaResult<void> | null = null;
  async authenticate(): Promise<OmadaResult<void>> { return { ok: true, value: undefined }; }
  async getSites() { return { ok: true as const, value: [] }; }
  async getAccessPoints() { return { ok: true as const, value: [] }; }
  async getClients() { return { ok: true as const, value: [] }; }
  async getClientSession() { return { ok: true as const, value: null }; }
  async authorizeClient(req: Parameters<OmadaPort["authorizeClient"]>[0]) {
    if (this.authResult && !this.authResult.ok) return this.authResult;
    this.authorized.push(req.client.clientMac);
    return { ok: true as const, value: { clientMac: req.client.clientMac, authorized: true, ip: null, apMac: null, ssidName: null } };
  }
  async disconnectClient(mac: string): Promise<OmadaResult<void>> {
    if (this.disconnectResult && !this.disconnectResult.ok) return this.disconnectResult;
    this.disconnected.push(mac); return { ok: true, value: undefined };
  }
}

export function setup() {
  const db = new MemoryDb(); const mpesa = new FakeMpesa(); const omada = new FakeOmada();
  let t = Date.parse("2026-12-02T10:00:00Z"); let id = 0;
  const clock = { now: () => new Date(t), advance: (ms: number) => { t += ms; } };
  const newId = () => `id${++id}`;
  db.clock = clock.now;
  const rewards = new RewardsService(db, clock.now);
  const sessions = new SessionService({ db, omada, now: clock.now, newId, expiryRetryAfterMs: 30_000 });
  const payments = new PaymentService({ db, mpesa, rewards, now: clock.now, newId, onPaid: async (pid) => { await sessions.activate(pid); } });
  db.contexts.set("ctx1", { clientMac: "AA-BB-CC-DD-EE-FF", apMac: "11-22-33-44-55-66", ssidName: "STARLINK", radioId: 0, site: "s", raw: {} });
  const addPkg = (p: InternetPackage) => db.packages.set(p.id, p);
  const cb = (checkoutRequestId: string, amount: number, over: Partial<ParsedStkCallback> = {}): ParsedStkCallback => ({
    merchantRequestId: `mr_${checkoutRequestId.slice(-1)}`, checkoutRequestId, resultCode: 0, resultDesc: "ok", amount, receipt: `RCPT${checkoutRequestId.slice(-1)}`, phone: "254713112926", ...over,
  });
  return { db, mpesa, omada, clock, rewards, sessions, payments, addPkg, cb };
}
