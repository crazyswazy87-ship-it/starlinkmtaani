import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, pkg } from "../testing/fixtures.ts";
import { ApiHandlers, normalizeMac, safeEqual, type HttpReq } from "./handlers.ts";
import { MpesaService, darajaTimestamp } from "../services/mpesa/MpesaService.ts";

const req = (over: Partial<HttpReq> = {}): HttpReq => ({ body: null, query: {}, params: {}, customerId: null, adminId: null, ip: "1.1.1.1", ...over });
function api() {
  const s = setup();
  const h = new ApiHandlers({ db: s.db, payments: s.payments, now: s.clock.now, newId: () => `n${Math.random().toString(36).slice(2)}`, mpesaCallbackSecret: "sekret", contextTtlMs: 7200_000 });
  return { s, h };
}
const data = (r: { body: unknown }) => (r.body as { data: any }).data;

test("context: normalises MAC, stores params, never trusts missing MAC", async () => {
  const { s, h } = api();
  const r = await h.createContext(req({ body: { params: { clientMac: "aa:bb:cc:dd:ee:01", apMac: "11-22-33-44-55-66", ssidName: "STARLINK", radioId: "1", site: "x" } } }));
  assert.equal(data(r).hasClient, true);
  assert.equal(s.db.contexts.get(data(r).contextId)?.clientMac, "AA-BB-CC-DD-EE-01");
  const none = await h.createContext(req({ body: { params: { foo: "bar" } } }));
  assert.deepEqual(data(none), { contextId: "", hasClient: false });
  assert.equal((await h.createContext(req({ body: {} }))).status, 400);
});

test("end to end through handlers: initiate -> callback -> status active", async () => {
  const { s, h } = api(); s.addPkg(pkg(50));
  const i = await h.initiate(req({ customerId: "c1", body: { contextId: "ctx1", packageId: "pkg50", phone: "0713 112 926", pointsToUse: 0 } }));
  assert.equal(i.status, 200);
  const pid = data(i).purchaseId;
  assert.equal(data(await h.purchaseStatus(req({ params: { id: pid } }))).connection, "waiting_payment");
  const pay = [...s.db.payments.values()][0]!;
  assert.equal(pay.phone, "254713112926");
  const cbBody = { Body: { stkCallback: { MerchantRequestID: pay.merchantRequestId, CheckoutRequestID: pay.checkoutRequestId, ResultCode: 0, ResultDesc: "ok",
    CallbackMetadata: { Item: [{ Name: "Amount", Value: 50 }, { Name: "MpesaReceiptNumber", Value: "R1" }] } } } };
  assert.equal((await h.mpesaCallback(req({ params: { secret: "wrong" }, body: cbBody }))).status, 404);
  assert.equal(s.omada.authorized.length, 0);
  assert.deepEqual((await h.mpesaCallback(req({ params: { secret: "sekret" }, body: cbBody }))).body, { ResultCode: 0, ResultDesc: "Accepted" });
  const st = data(await h.purchaseStatus(req({ params: { id: pid } })));
  assert.equal(st.connection, "active"); assert.equal(st.pointsEarned, 5); assert.equal(st.pointsBalance, 5);
});

test("paid but controller permanently rejects: customer is told activating, never 'failed'", async () => {
  const { s, h } = api(); s.addPkg(pkg(50));
  s.omada.authResult = { ok: false, retryable: false, code: "X", message: "x" };
  const i = await h.initiate(req({ body: { contextId: "ctx1", packageId: "pkg50", phone: "0713112926", pointsToUse: 0 } }));
  const pay = [...s.db.payments.values()][0]!;
  await s.payments.handleCallback(s.cb(pay.checkoutRequestId!, 50));
  assert.equal(data(await h.purchaseStatus(req({ params: { id: data(i).purchaseId } }))).connection, "activating");
});

test("expired session reported as expired", async () => {
  const { s, h } = api(); s.addPkg(pkg(50, 10));
  const i = await h.initiate(req({ body: { contextId: "ctx1", packageId: "pkg50", phone: "0713112926", pointsToUse: 0 } }));
  await s.payments.handleCallback(s.cb([...s.db.payments.values()][0]!.checkoutRequestId!, 50));
  s.clock.advance(11 * 60_000);
  assert.equal(data(await h.purchaseStatus(req({ params: { id: data(i).purchaseId } }))).connection, "expired");
});

test("validation rejects bad input", async () => {
  const { h } = api();
  for (const body of [null, {}, { contextId: "c", packageId: "p", pointsToUse: -1 }, { contextId: "c", packageId: "p", pointsToUse: 1.5 }, { contextId: "c", packageId: "p", pointsToUse: 0, phone: "12" }])
    assert.equal((await h.initiate(req({ body }))).status, 400);
});

test("points without identity -> 401", async () => {
  const { s, h } = api(); s.addPkg(pkg(50));
  assert.equal((await h.initiate(req({ body: { contextId: "ctx1", packageId: "pkg50", phone: "0713112926", pointsToUse: 20 } }))).status, 401);
});

test("packages endpoint only returns active ones", async () => {
  const { s, h } = api(); s.addPkg(pkg(10)); s.addPkg(pkg(20, 60, { isActive: false }));
  assert.equal(data(await h.packages()).length, 1);
});

test("helpers", () => {
  assert.equal(normalizeMac("aa:bb:cc:dd:ee:ff"), "AA-BB-CC-DD-EE-FF"); assert.equal(normalizeMac("zz"), null);
  assert.ok(safeEqual("abc", "abc")); assert.ok(!safeEqual("abc", "abd")); assert.ok(!safeEqual("abc", "ab"));
});

test("Daraja: timestamp in EAT, request shape, token cached, failures surfaced", async () => {
  assert.equal(darajaTimestamp(new Date("2026-12-02T10:00:00Z")), "20261202130000");
  const calls: Array<{ url: string; body?: string; headers?: Record<string, string> }> = [];
  const f = async (url: string, init?: { body?: string; headers?: Record<string, string> }) => {
    calls.push({ url, ...(init?.body ? { body: init.body } : {}), ...(init?.headers ? { headers: init.headers } : {}) });
    const json = url.includes("oauth") ? { access_token: "tok", expires_in: "3599" } : { ResponseCode: "0", CheckoutRequestID: "ws_1", MerchantRequestID: "m_1" };
    return { ok: true, status: 200, json: async () => json };
  };
  const m = new MpesaService({ env: "sandbox", consumerKey: "k", consumerSecret: "s", shortcode: "174379", transactionType: "CustomerPayBillOnline", partyB: "174379", passkey: "pk", callbackUrl: "https://x/cb" }, f, () => new Date("2026-12-02T10:00:00Z"));
  const r1 = await m.stkPush({ phone: "254713112926", amount: 20, accountReference: "ref", description: "wifi" });
  await m.stkPush({ phone: "254713112926", amount: 20, accountReference: "ref", description: "wifi" });
  assert.deepEqual(r1, { ok: true, checkoutRequestId: "ws_1", merchantRequestId: "m_1" });
  assert.equal(calls.filter((c) => c.url.includes("oauth")).length, 1, "token cached");
  const body = JSON.parse(calls.find((c) => c.url.includes("processrequest"))!.body!);
  assert.equal(body.Password, btoa("174379pk20261202130000")); assert.equal(body.Amount, 20); assert.equal(body.Timestamp, "20261202130000");
  assert.equal(calls[0]!.headers!["Authorization"], `Basic ${btoa("k:s")}`);
  assert.equal((await m.stkPush({ phone: "254713112926", amount: 0, accountReference: "r", description: "d" })).ok, false);

  const bad = new MpesaService({ env: "sandbox", consumerKey: "k", consumerSecret: "s", shortcode: "1", transactionType: "CustomerPayBillOnline", partyB: "1", passkey: "p", callbackUrl: "u" },
    async () => ({ ok: false, status: 401, json: async () => ({}) }));
  assert.equal((await bad.stkPush({ phone: "254713112926", amount: 10, accountReference: "r", description: "d" })).ok, false);
});
