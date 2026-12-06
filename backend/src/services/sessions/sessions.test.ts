import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, pkg } from "../../testing/fixtures.ts";

async function paid(s: ReturnType<typeof setup>) {
  s.addPkg(pkg(10, 30));
  const r = await s.payments.initiate({ contextId: "ctx1", customerId: "c1", packageId: "pkg10", phone: "254713112926", pointsToUse: 0 });
  assert.ok(r.ok);
  const p = [...s.db.payments.values()][0]!;
  return { r, p };
}

test("controller down at payment time: paid, stays activating, retry succeeds", async () => {
  const s = setup(); s.omada.authResult = { ok: false, retryable: true, code: "TIMEOUT", message: "controller unreachable" };
  const { r, p } = await paid(s);
  await s.payments.handleCallback(s.cb(p.checkoutRequestId!, 10));
  assert.equal((await s.db.getPurchase(r.purchaseId))?.status, "paid");
  assert.equal((await s.db.getSessionByPurchase(r.purchaseId))?.status, "activating");
  s.omada.authResult = null;
  assert.equal(await s.sessions.retryActivations(), 1);
  assert.equal((await s.db.getSessionByPurchase(r.purchaseId))?.status, "active");
});

test("permanent authorization failure: session failed, payment preserved", async () => {
  const s = setup(); s.omada.authResult = { ok: false, retryable: false, code: "REJECTED", message: "no" };
  const { r, p } = await paid(s);
  await s.payments.handleCallback(s.cb(p.checkoutRequestId!, 10));
  const sess = await s.db.getSessionByPurchase(r.purchaseId);
  assert.equal(sess?.status, "failed"); assert.equal(sess?.authorizationStatus, "failed");
  assert.equal((await s.db.getPayment(p.id))?.status, "successful");
});

test("gives up after max attempts", async () => {
  const s = setup(); s.omada.authResult = { ok: false, retryable: true, code: "T", message: "t" };
  const { r, p } = await paid(s);
  await s.payments.handleCallback(s.cb(p.checkoutRequestId!, 10));
  for (let i = 0; i < 10; i++) await s.sessions.retryActivations();
  assert.equal((await s.db.getSessionByPurchase(r.purchaseId))?.status, "failed");
});

test("activation is idempotent: one session, one authorization", async () => {
  const s = setup(); const { r, p } = await paid(s);
  await s.payments.handleCallback(s.cb(p.checkoutRequestId!, 10));
  await Promise.all([s.sessions.activate(r.purchaseId), s.sessions.activate(r.purchaseId)]);
  assert.equal(s.db.sessions.size, 1); assert.equal(s.omada.authorized.length, 1);
});

test("never activates an unpaid purchase", async () => {
  const s = setup(); const { r } = await paid(s);
  assert.equal(await s.sessions.activate(r.purchaseId), null); assert.equal(s.omada.authorized.length, 0);
});

test("expiry: disconnects after expiry time, not before", async () => {
  const s = setup(); const { r, p } = await paid(s);
  await s.payments.handleCallback(s.cb(p.checkoutRequestId!, 10));
  s.clock.advance(29 * 60_000);
  assert.deepEqual(await s.sessions.sweepExpired(), { expired: 0, retryLater: 0 });
  s.clock.advance(2 * 60_000);
  assert.deepEqual(await s.sessions.sweepExpired(), { expired: 1, retryLater: 0 });
  assert.equal((await s.db.getSessionByPurchase(r.purchaseId))?.status, "expired");
  assert.deepEqual(s.omada.disconnected, ["AA-BB-CC-DD-EE-FF"]);
});

test("duplicate expiry job runs disconnect once", async () => {
  const s = setup(); const { p } = await paid(s);
  await s.payments.handleCallback(s.cb(p.checkoutRequestId!, 10));
  s.clock.advance(31 * 60_000);
  await Promise.all([s.sessions.sweepExpired(), s.sessions.sweepExpired()]);
  assert.equal(s.omada.disconnected.length, 1);
});

test("controller down during expiry: retried after backoff, not hammered", async () => {
  const s = setup(); const { r, p } = await paid(s);
  await s.payments.handleCallback(s.cb(p.checkoutRequestId!, 10));
  s.clock.advance(31 * 60_000);
  s.omada.disconnectResult = { ok: false, retryable: true, code: "TIMEOUT", message: "down" };
  assert.deepEqual(await s.sessions.sweepExpired(), { expired: 0, retryLater: 1 });
  assert.equal((await s.db.getSessionByPurchase(r.purchaseId))?.status, "expiring");
  assert.deepEqual(await s.sessions.sweepExpired(), { expired: 0, retryLater: 0 }); // inside backoff
  s.omada.disconnectResult = null; s.clock.advance(31_000);
  assert.deepEqual(await s.sessions.sweepExpired(), { expired: 1, retryLater: 0 });
});
