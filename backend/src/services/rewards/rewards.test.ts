import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, pkg } from "../../testing/fixtures.ts";

const give = async (s: ReturnType<typeof setup>, pts: number) => { await s.rewards.award("cust1", `seed${pts}`, pts); };
const base = { contextId: "ctx1", customerId: "cust1", packageId: "pkg100", phone: "254713112926" };

test("full points purchase: no STK, session active, no points earned", async () => {
  const s = setup(); s.addPkg(pkg(20, 60, { id: "pkg100" })); await give(s, 50);
  const r = await s.payments.initiate({ ...base, pointsToUse: 20 });
  assert.ok(r.ok && !r.stkSent && r.mpesaAmount === 0);
  assert.equal(s.mpesa.calls.length, 0);
  assert.equal(s.db.rewards.get("cust1")?.available, 30);
  assert.equal((await s.db.getSessionByPurchase(r.purchaseId))?.status, "active");
});

test("split: KSh 100 with 60 points -> KSh 40 M-Pesa, earns 4 points", async () => {
  const s = setup(); s.addPkg(pkg(100)); await give(s, 60);
  const r = await s.payments.initiate({ ...base, pointsToUse: 60 });
  assert.ok(r.ok && r.mpesaAmount === 40 && r.stkSent);
  assert.equal(s.db.rewards.get("cust1")?.available, 0);
  assert.equal(s.omada.authorized.length, 0, "not active until M-Pesa verified");
  const p = [...s.db.payments.values()][0]!;
  await s.payments.handleCallback(s.cb(p.checkoutRequestId!, 40));
  assert.equal(s.db.rewards.get("cust1")?.available, 4);
  assert.equal(s.omada.authorized.length, 1);
});

test("insufficient balance rejected", async () => {
  const s = setup(); s.addPkg(pkg(100)); await give(s, 30);
  const r = await s.payments.initiate({ ...base, pointsToUse: 60 });
  assert.ok(!r.ok && r.error === "POINTS_INVALID");
});

test("points need an identified customer", async () => {
  const s = setup(); s.addPkg(pkg(100));
  const r = await s.payments.initiate({ ...base, customerId: null, pointsToUse: 20 });
  assert.ok(!r.ok && r.error === "AUTH_REQUIRED");
});

test("simultaneous redemptions cannot spend the same points twice", async () => {
  const s = setup(); await give(s, 50);
  const [a, b] = await Promise.all([s.rewards.redeem("cust1", "purchaseA", 50), s.rewards.redeem("cust1", "purchaseB", 50)]);
  assert.deepEqual([a, b].sort(), ["applied", "insufficient"]);
  assert.equal(s.db.rewards.get("cust1")?.available, 0);
});

test("duplicate redemption of same purchase deducts once", async () => {
  const s = setup(); await give(s, 50);
  await s.rewards.redeem("cust1", "p1", 20);
  assert.equal(await s.rewards.redeem("cust1", "p1", 20), "duplicate");
  assert.equal(s.db.rewards.get("cust1")?.available, 30);
});

test("failed M-Pesa leg restores points once (compensating ledger entry)", async () => {
  const s = setup(); s.addPkg(pkg(100)); await give(s, 60);
  const r = await s.payments.initiate({ ...base, pointsToUse: 60 });
  assert.ok(r.ok);
  const p = [...s.db.payments.values()][0]!;
  const fail = s.cb(p.checkoutRequestId!, 40, { resultCode: 1, amount: null, receipt: null });
  await s.payments.handleCallback(fail); await s.payments.handleCallback(fail);
  assert.equal(s.db.rewards.get("cust1")?.available, 60);
  assert.equal(s.db.ledger.filter((l) => l.type === "refund_reversal").length, 1);
});

test("STK rejection restores points", async () => {
  const s = setup(); s.addPkg(pkg(100)); await give(s, 60); s.mpesa.next = { ok: false, message: "x" };
  await s.payments.initiate({ ...base, pointsToUse: 60 });
  assert.equal(s.db.rewards.get("cust1")?.available, 60);
});

test("ledger records previous and new balance", async () => {
  const s = setup(); await give(s, 50); await s.rewards.redeem("cust1", "p1", 20);
  const last = s.db.ledger.at(-1)!;
  assert.equal(last.previousBalance, 50); assert.equal(last.newBalance, 30);
});

test("points only earned once per payment even if award retried", async () => {
  const s = setup(); await s.rewards.award("cust1", "pay1", 5); await s.rewards.award("cust1", "pay1", 5);
  assert.equal(s.db.rewards.get("cust1")?.available, 5);
});
