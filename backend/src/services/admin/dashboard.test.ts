import { test } from "node:test";
import assert from "node:assert/strict";
import { setupFull, pkg } from "../../testing/full.ts";

type S = Awaited<ReturnType<typeof setupFull>>;
async function pay(s: S, price: number, mins: number) {
  s.addPkg(pkg(price, mins));
  const r = await s.call("POST", "/payments/initiate", { contextId: "ctx1", packageId: `pkg${price}`, phone: "0713112926", pointsToUse: 0 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const p = [...s.db.payments.values()].at(-1)!;
  await s.payments.handleCallback(s.cb(p.checkoutRequestId!, p.amount));
  return s.data(r).purchaseId as string;
}

test("receipts: requires sign-in, totals use real paid purchases, includes duration and session timing", async () => {
  const s = await setupFull();
  assert.equal((await s.call("GET", "/account/receipts")).status, 401);
  await s.signIn(); const a = await pay(s, 50, 60); await pay(s, 30, 30);
  const out = s.data(await s.call("GET", "/account/receipts"));
  assert.equal(out.summary.totalSpentKsh, 80); assert.equal(out.summary.packagesPurchased, 2); assert.ok(out.summary.mostRecent);
  const item = out.items.find((i: { purchaseId: string }) => i.purchaseId === a);
  assert.equal(item.durationMinutes, 60); assert.equal(item.status, "paid"); assert.ok(item.receipt, "M-Pesa receipt shown");
  assert.ok(item.expiryTime && item.startTime, "linked session timing present");
});

test("receipts: a customer only ever sees their own purchases", async () => {
  const s = await setupFull();
  await s.signIn("0713112926"); await pay(s, 50, 60);
  await s.call("POST", "/auth/logout");
  await s.signIn("0722000111");
  const out = s.data(await s.call("GET", "/account/receipts"));
  assert.equal(out.items.length, 0); assert.equal(out.summary.totalSpentKsh, 0); assert.equal(out.summary.mostRecent, null);
  assert.equal((await s.call("GET", "/account/receipts", undefined, { query: { customerId: "other" } })).status, 200, "query params are ignored");
});

test("admin sessions board: admin only, scopes, expiring-soon, remaining never negative", async () => {
  const s = await setupFull();
  await s.signIn(); await pay(s, 50, 60); await pay(s, 20, 10);
  assert.equal((await s.call("GET", "/admin/sessions")).status, 401, "customer cookie is not admin");
  await s.call("POST", "/admin/login", { email: "admin@example.com", password: "correct horse battery" });
  const live = s.data(await s.call("GET", "/admin/sessions", undefined, { query: { scope: "live" } }));
  assert.equal(live.counts.live, 2); assert.equal(live.rows.length, 2);
  assert.equal(live.rows[0].phone, "254713112926"); assert.equal(live.rows[0].expiringSoon, true, "10 min package is inside the 15 min window, sorted first");
  assert.equal(live.counts.expiring, 1);
  const soon = s.data(await s.call("GET", "/admin/sessions", undefined, { query: { scope: "expiring", soon: "5" } }));
  assert.equal(soon.rows.length, 0, "custom window respected");
  s.clock.advance(11 * 60_000);
  await s.sessions.sweepExpired();
  const exp = s.data(await s.call("GET", "/admin/sessions", undefined, { query: { scope: "expired" } }));
  assert.equal(exp.rows.length, 1); assert.equal(exp.rows[0].remainingSeconds, 0);
  assert.equal(s.data(await s.call("GET", "/admin/sessions", undefined, { query: { scope: "live" } })).rows.length, 1);
});
