import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, pkg } from "../../testing/fixtures.ts";

const base = { contextId: "ctx1", customerId: "cust1", packageId: "pkg50", phone: "254713112926", pointsToUse: 0 };
async function begin(s: ReturnType<typeof setup>, over: Partial<typeof base> = {}) {
  s.addPkg(pkg(50));
  const r = await s.payments.initiate({ ...base, ...over });
  assert.ok(r.ok); return r;
}
const checkoutOf = (s: ReturnType<typeof setup>, purchaseId: string) => [...s.db.payments.values()].find((p) => p.purchaseId === purchaseId)!;

test("STK push success -> payment verified, 5 points, session active", async () => {
  const s = setup(); const r = await begin(s);
  const p = checkoutOf(s, r.purchaseId);
  assert.equal(p.status, "initiated");
  assert.equal(s.omada.authorized.length, 0, "no access before verified callback");
  assert.equal(await s.payments.handleCallback(s.cb(p.checkoutRequestId!, 50)), "processed");
  assert.equal(s.db.rewards.get("cust1")?.available, 5);
  const sess = await s.db.getSessionByPurchase(r.purchaseId);
  assert.equal(sess?.status, "active");
  assert.equal(sess?.expiryTime, "2026-12-02T11:00:00.000Z");
  assert.equal(s.omada.authorized.length, 1);
});

test("duplicate callback: one award, one authorization", async () => {
  const s = setup(); const r = await begin(s); const p = checkoutOf(s, r.purchaseId);
  const cb = s.cb(p.checkoutRequestId!, 50);
  const results = await Promise.all([s.payments.handleCallback(cb), s.payments.handleCallback(cb), s.payments.handleCallback(cb)]);
  assert.equal(results.filter((x) => x === "processed").length, 1);
  assert.equal(s.db.rewards.get("cust1")?.available, 5);
  assert.equal(s.omada.authorized.length, 1);
  assert.equal(s.db.ledger.length, 1);
});

test("failed payment: no points, no access", async () => {
  const s = setup(); const r = await begin(s); const p = checkoutOf(s, r.purchaseId);
  await s.payments.handleCallback(s.cb(p.checkoutRequestId!, 50, { resultCode: 1, resultDesc: "insufficient funds", amount: null, receipt: null }));
  assert.equal((await s.db.getPayment(p.id))?.status, "failed");
  assert.equal(s.db.rewards.get("cust1"), undefined);
  assert.equal(s.omada.authorized.length, 0);
});

test("cancelled by user (1032)", async () => {
  const s = setup(); const r = await begin(s); const p = checkoutOf(s, r.purchaseId);
  await s.payments.handleCallback(s.cb(p.checkoutRequestId!, 50, { resultCode: 1032, amount: null, receipt: null }));
  assert.equal((await s.db.getPayment(p.id))?.status, "cancelled");
});

test("invalid callback: wrong amount -> reconciliation, no access", async () => {
  const s = setup(); const r = await begin(s); const p = checkoutOf(s, r.purchaseId);
  assert.equal(await s.payments.handleCallback(s.cb(p.checkoutRequestId!, 1)), "mismatch");
  assert.equal((await s.db.getPayment(p.id))?.status, "reconciliation_required");
  assert.equal(s.omada.authorized.length, 0);
});

test("unknown checkout id is ignored", async () => {
  const s = setup(); await begin(s);
  assert.equal(await s.payments.handleCallback(s.cb("ws_CO_999", 50)), "unknown");
});

test("pending payment grants nothing", async () => {
  const s = setup(); await begin(s);
  assert.equal(s.omada.authorized.length, 0); assert.equal(s.db.sessions.size, 0);
});

test("timeout: stale initiated payment expires; late success needs reconciliation", async () => {
  const s = setup(); const r = await begin(s); const p = checkoutOf(s, r.purchaseId);
  s.clock.advance(5 * 60_000);
  assert.deepEqual(await s.payments.reconcile(60_000, 120_000), { resolved: 0, expired: 1 });
  assert.equal((await s.db.getPayment(p.id))?.status, "expired");
  await s.payments.handleCallback(s.cb(p.checkoutRequestId!, 50));
  assert.equal((await s.db.getPayment(p.id))?.status, "reconciliation_required");
  assert.equal(s.omada.authorized.length, 0);
});

test("STK push rejected by Safaricom -> failed, nothing granted", async () => {
  const s = setup(); s.mpesa.next = { ok: false, message: "bad" }; s.addPkg(pkg(50));
  const r = await s.payments.initiate({ ...base });
  assert.ok(!r.ok && r.error === "STK_FAILED");
});

test("price comes from the backend package, not the client", async () => {
  const s = setup(); s.addPkg(pkg(50));
  const r = await s.payments.initiate({ ...base });
  assert.ok(r.ok && r.mpesaAmount === 50 && s.mpesa.calls[0]?.amount === 50);
});

test("inactive package rejected", async () => {
  const s = setup(); s.addPkg(pkg(50, 60, { isActive: false }));
  const r = await s.payments.initiate({ ...base });
  assert.ok(!r.ok && r.error === "PACKAGE_UNAVAILABLE");
});
