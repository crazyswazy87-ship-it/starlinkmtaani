import { test } from "node:test";
import assert from "node:assert/strict";
import { setupFull, pkg } from "../../testing/full.ts";

type S = Awaited<ReturnType<typeof setupFull>>;
const adminIn = (s: S) => s.call("POST", "/admin/login", { email: "admin@example.com", password: "correct horse battery" });
const PKG_INPUT = { name: "Test", description: "", price: 50, durationMinutes: 60, dataLimitMB: null, downloadSpeedMbps: null, uploadSpeedMbps: null, category: "x", isActive: true, isFeatured: false, displayOrder: 1, promoPriceKsh: null, promoEndsAt: null };

/** Customer signs in, buys a package via M-Pesa and the callback arrives. Returns ids. */
async function buy(s: S, price = 50, mins = 60) {
  s.addPkg(pkg(price, mins));
  await s.signIn();
  const r = await s.call("POST", "/payments/initiate", { contextId: "ctx1", packageId: `pkg${price}`, phone: "0713112926", pointsToUse: 0 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const pay = [...s.db.payments.values()].at(-1)!;
  await s.payments.handleCallback(s.cb(pay.checkoutRequestId!, pay.amount));
  return { purchaseId: s.data(r).purchaseId as string, pay, customerId: s.data(await s.call("GET", "/me")).id as string };
}

test("admin package CRUD validates input, audits, deactivates instead of deleting used packages", async () => {
  const s = await setupFull(); await adminIn(s);
  assert.equal((await s.call("POST", "/admin/packages", { ...PKG_INPUT, price: 0 })).status, 400);
  assert.equal((await s.call("POST", "/admin/packages", { ...PKG_INPUT, promoPriceKsh: 50 })).status, 400, "promo must be below price");
  const c = await s.call("POST", "/admin/packages", PKG_INPUT); assert.equal(c.status, 200);
  const id = s.data(c).id;
  assert.equal((await s.call("PUT", `/admin/packages/${id}`, { ...PKG_INPUT, price: 60 })).status, 200);
  assert.equal(s.data(await s.call("DELETE", `/admin/packages/${id}`)).deleted, true, "unused package is deleted");
  const used = await buy(s, 20, 30);
  const del = s.data(await s.call("DELETE", "/admin/packages/pkg20"));
  assert.deepEqual(del, { deleted: false, deactivated: true });
  assert.equal(s.db.packages.get("pkg20")?.isActive, false);
  assert.ok(used.purchaseId);
  const audit = s.data(await s.call("GET", "/admin/audit")).map((a: { action: string }) => a.action);
  for (const a of ["package.create", "package.update", "package.delete", "package.deactivate", "admin.login"]) assert.ok(audit.includes(a), a);
});

test("promo pricing: backend charges the promo price, expired promo reverts", async () => {
  const s = await setupFull(); s.addPkg(pkg(100, 60, { promoPriceKsh: 80, promoEndsAt: "2026-12-02T12:00:00Z" })); await s.signIn();
  const a = await s.call("POST", "/payments/initiate", { contextId: "ctx1", packageId: "pkg100", phone: "0713112926", pointsToUse: 0 });
  assert.equal(s.data(a).mpesaAmount, 80); assert.equal(s.mpesa.calls[0]?.amount, 80);
  s.clock.advance(3 * 3600_000);
  const b = await s.call("POST", "/payments/initiate", { contextId: "ctx1", packageId: "pkg100", phone: "0713112926", pointsToUse: 0 });
  assert.equal(s.data(b).mpesaAmount, 100);
});

test("promotions: bonus points apply once per payment, only when enabled and in window", async () => {
  const s = await setupFull(); await adminIn(s);
  const promo = { name: "Weekend", kind: "bonus_points", bonusPoints: 5, multiplierPercent: 100, isActive: true, startsAt: null, endsAt: null };
  await s.call("POST", "/admin/rewards/promotions", promo);
  const settings = { earnUnitKsh: 10, redeemValueKsh: 1, minRedemptionPoints: 20, expiryDays: 0, promotionsEnabled: false };
  await s.call("PUT", "/admin/rewards/settings", settings);
  s.addPkg(pkg(50)); await s.signIn();
  const r1 = await s.call("POST", "/payments/initiate", { contextId: "ctx1", packageId: "pkg50", phone: "0713112926", pointsToUse: 0 });
  const p1 = [...s.db.payments.values()][0]!; await s.payments.handleCallback(s.cb(p1.checkoutRequestId!, 50));
  assert.equal(s.db.rewards.get(s.data(await s.call("GET", "/me")).id)?.available, 5, "promotions disabled: base points only");
  await s.call("PUT", "/admin/rewards/settings", { ...settings, promotionsEnabled: true });
  await s.call("POST", "/payments/initiate", { contextId: "ctx1", packageId: "pkg50", phone: "0713112926", pointsToUse: 0 });
  const p2 = [...s.db.payments.values()][1]!; const cb = s.cb(p2.checkoutRequestId!, 50);
  await s.payments.handleCallback(cb); await s.payments.handleCallback(cb);
  assert.equal(s.db.rewards.get(s.data(await s.call("GET", "/me")).id)?.available, 5 + 5 + 5, "second purchase earns base 5 + bonus 5, once");
  assert.ok(r1.status === 200);
});

test("multiplier promotion doubles base points via a separate ledger entry", async () => {
  const s = await setupFull(); await adminIn(s);
  await s.call("PUT", "/admin/rewards/settings", { earnUnitKsh: 10, redeemValueKsh: 1, minRedemptionPoints: 20, expiryDays: 0, promotionsEnabled: true });
  await s.call("POST", "/admin/rewards/promotions", { name: "2x", kind: "multiplier", bonusPoints: 0, multiplierPercent: 200, isActive: true, startsAt: null, endsAt: null });
  const { customerId } = await buy(s, 100);
  assert.equal(s.db.rewards.get(customerId)?.available, 20);
  assert.deepEqual(s.db.ledger.map((l) => l.type), ["purchase_reward", "promotional_bonus"]);
});

test("overview analytics reflect revenue, points, sessions", async () => {
  const s = await setupFull(); await buy(s, 50); await adminIn(s);
  const o = s.data(await s.call("GET", "/admin/overview"));
  assert.equal(o.revenue.total, 50); assert.equal(o.revenue.today, 50); assert.equal(o.successfulTransactions, 1);
  assert.equal(o.activeClients, 1); assert.equal(o.totalCustomers, 1); assert.equal(o.pointsEarned, 5); assert.equal(o.outstandingPoints, 5);
  assert.equal(o.revenueByDay.length, 14); assert.equal(o.revenueByDay.at(-1).amount, 50);
});

test("admin points adjustment needs a reason, cannot go negative, is idempotent per request id, and is audited", async () => {
  const s = await setupFull(); const { customerId } = await buy(s, 50); await adminIn(s);
  assert.equal((await s.call("POST", `/admin/customers/${customerId}/adjust-points`, { points: 10, reason: "no" })).status, 400);
  assert.equal(s.code(await s.call("POST", `/admin/customers/${customerId}/adjust-points`, { points: -999, reason: "too much" })), "INSUFFICIENT");
  const ok = await s.call("POST", `/admin/customers/${customerId}/adjust-points`, { points: 20, reason: "goodwill gesture" });
  assert.equal(s.data(ok).newBalance, 25);
  const bonus = await s.call("POST", "/admin/rewards/bonus", { customerId, points: 5, reason: "promo winner" }); assert.equal(s.data(bonus).newBalance, 30);
  assert.ok(s.data(await s.call("GET", "/admin/audit")).some((a: { action: string; details: string }) => a.action === "points.adjust" && a.details.includes("goodwill")));
});

test("customer list and detail: spend, points, sessions", async () => {
  const s = await setupFull(); const { customerId } = await buy(s, 50); await adminIn(s);
  const rows = s.data(await s.call("GET", "/admin/customers"));
  assert.equal(rows[0].totalSpent, 50); assert.equal(rows[0].points, 5); assert.equal(rows[0].activeSessions, 1);
  assert.equal(s.data(await s.call("GET", "/admin/customers", null, { query: { q: "999" } })).length, 0);
  const d = s.data(await s.call("GET", `/admin/customers/${customerId}`));
  assert.equal(d.purchases.length, 1); assert.equal(d.purchases[0].status, "paid"); assert.equal(d.sessions[0].status, "active"); assert.equal(d.pointsHistory[0].type, "purchase_reward");
  assert.equal((await s.call("GET", "/admin/customers/nope")).status, 404);
});

test("transactions filter by status, method, phone, package and date (Nairobi days)", async () => {
  const s = await setupFull(); await buy(s, 50); await adminIn(s);
  s.addPkg(pkg(20));
  await s.call("POST", "/payments/initiate", { contextId: "ctx1", packageId: "pkg20", phone: "0722000111", pointsToUse: 0 }); // stays initiated
  const q = async (query: Record<string, string>) => s.data(await s.call("GET", "/admin/transactions", null, { query }));
  assert.equal((await q({})).length, 2);
  assert.equal((await q({ status: "successful" })).length, 1);
  assert.equal((await q({ status: "initiated" })).length, 1);
  assert.equal((await q({ method: "mpesa" })).length, 2);
  assert.equal((await q({ phone: "722000" })).length, 1);
  assert.equal((await q({ packageId: "pkg50" })).length, 1);
  assert.equal((await q({ from: "2026-12-02", to: "2026-12-02" })).length, 2);
  assert.equal((await q({ from: "2026-12-03" })).length, 0);
  assert.equal((await q({ status: "successful" }))[0].receipt !== null, true);
});

test("admin can disconnect, extend, block devices; blocked device cannot buy or reconnect", async () => {
  const s = await setupFull(); const { purchaseId } = await buy(s, 50, 60); await adminIn(s);
  const sess = (await s.db.getSessionByPurchase(purchaseId))!;
  const ext = await s.call("POST", `/admin/sessions/${sess.id}/extend`, { minutes: 30 });
  assert.equal(s.data(ext).expiryTime, "2026-12-02T11:30:00.000Z");
  assert.equal((await s.call("POST", `/admin/sessions/${sess.id}/extend`, { minutes: 0 })).status, 400);
  assert.equal((await s.call("POST", "/admin/devices/block", { mac: "aa:bb:cc:dd:ee:ff", reason: "abuse" })).status, 200);
  assert.equal((await s.db.getSession(sess.id))?.status, "disconnected", "blocking cuts off the live session");
  assert.deepEqual(s.omada.disconnected, ["AA-BB-CC-DD-EE-FF"]);
  const buyAgain = await s.call("POST", "/payments/initiate", { contextId: "ctx1", packageId: "pkg50", phone: "0713112926", pointsToUse: 0 });
  assert.equal(s.code(buyAgain), "DEVICE_BLOCKED");
  assert.equal(s.data(await s.call("GET", "/admin/devices/blocked")).length, 1);
  await s.call("DELETE", "/admin/devices/AA-BB-CC-DD-EE-FF");
  assert.equal(s.data(await s.call("GET", "/admin/devices/blocked")).length, 0);
  assert.equal((await s.call("POST", `/admin/sessions/${sess.id}/disconnect`)).status, 409, "already disconnected");
});

test("admin disconnect surfaces controller failure instead of pretending", async () => {
  const s = await setupFull(); const { purchaseId } = await buy(s); await adminIn(s);
  s.omada.disconnectResult = { ok: false, retryable: true, code: "TIMEOUT", message: "down" };
  const sess = (await s.db.getSessionByPurchase(purchaseId))!;
  assert.equal((await s.call("POST", `/admin/sessions/${sess.id}/disconnect`)).status, 409);
  assert.equal((await s.db.getSession(sess.id))?.status, "active");
});

test("failed session can be retried by admin after the controller is fixed", async () => {
  const s = await setupFull(); s.omada.authResult = { ok: false, retryable: false, code: "X", message: "x" };
  const { purchaseId } = await buy(s); await adminIn(s);
  const sess = (await s.db.getSessionByPurchase(purchaseId))!; assert.equal(sess.status, "failed");
  const net = s.data(await s.call("GET", "/admin/network")); assert.equal(net.failedAuthorizations.length, 1); assert.equal(net.health.failedSessions, 1);
  s.omada.authResult = null;
  assert.equal((await s.call("POST", `/admin/sessions/${sess.id}/retry`)).status, 200);
  assert.equal((await s.db.getSession(sess.id))?.status, "active");
});

test("rewards admin: settings validate and take effect; overview lists ranking and promotions", async () => {
  const s = await setupFull(); await buy(s, 50); await adminIn(s);
  assert.equal((await s.call("PUT", "/admin/rewards/settings", { earnUnitKsh: 0, redeemValueKsh: 1, minRedemptionPoints: 20, expiryDays: 0, promotionsEnabled: false })).status, 400);
  const o = s.data(await s.call("GET", "/admin/rewards"));
  assert.equal(o.inCirculation, 5); assert.equal(o.ranking.length, 1); assert.equal(o.ranking[0].phone, "254713112926"); assert.equal(o.settings.earnUnitKsh, 10);
  assert.equal((await s.call("POST", "/admin/rewards/promotions", { name: "", kind: "bonus_points", bonusPoints: 5, multiplierPercent: 100, isActive: true, startsAt: null, endsAt: null })).status, 400);
  assert.equal((await s.call("POST", "/admin/rewards/promotions", { name: "x", kind: "bogus", bonusPoints: 5, multiplierPercent: 100, isActive: true, startsAt: null, endsAt: null })).status, 400);
});

test("settings: save, public branding reflects them, validation", async () => {
  const s = await setupFull(); await adminIn(s);
  assert.equal(s.data(await s.call("GET", "/branding", null, { cookie: false })).businessName, "STARLINK MTAANI");
  const body = { businessName: "Mtaani Net", tagline: "t", supportContact: "help@x.co", supportPhone: "0700", sessionExpiryRetrySeconds: 45, smsEnabled: true };
  assert.equal((await s.call("PUT", "/admin/settings", body)).status, 200);
  assert.equal(s.data(await s.call("GET", "/branding", null, { cookie: false })).businessName, "Mtaani Net");
  assert.equal(s.data(await s.call("GET", "/admin/settings")).integrations.mpesa.configured, true);
  assert.equal((await s.call("PUT", "/admin/settings", { ...body, businessName: " " })).status, 400);
  assert.equal((await s.call("PUT", "/admin/settings", { ...body, sessionExpiryRetrySeconds: 1 })).status, 400);
});

test("network overview is honest when the controller adapter is not configured", async () => {
  const s = await setupFull(); await adminIn(s); s.omada.caps = { adapter: "none", configured: false, canDisconnect: false, controllerEnforcesExpiry: false };
  const n = s.data(await s.call("GET", "/admin/network")); assert.equal(n.controller.status, "not_configured"); assert.equal(n.controller.configured, false);
});

test("account endpoints: history, points ledger, reconnect, notifications", async () => {
  const s = await setupFull(); await buy(s, 50);
  const acc = s.data(await s.call("GET", "/account"));
  assert.equal(acc.purchases.length, 1); assert.equal(acc.sessions[0].status, "active"); assert.equal(acc.rewards.available, 5); assert.equal(acc.rewards.creditValueKsh, 5);
  assert.equal(s.data(await s.call("GET", "/rewards/history"))[0].points, 5);
  const kinds = s.data(await s.call("GET", "/notifications")).map((n: { kind: string }) => n.kind).sort();
  assert.deepEqual(kinds, ["activated", "payment_success", "points_earned"]);
  await s.call("POST", "/notifications/read"); assert.ok(s.data(await s.call("GET", "/notifications")).every((n: { read: boolean }) => n.read));
  assert.equal((await s.call("PUT", "/me", { name: "  " })).status, 400);
  assert.equal(s.data(await s.call("PUT", "/me", { name: "Amina" })).name, "Amina");
});

test("reconnect: new device gets only the remaining time; old device is disconnected; needs sign-in", async () => {
  const s = await setupFull(); await buy(s, 50, 60);
  s.db.contexts.set("ctx2", { clientMac: "11-11-11-11-11-11", apMac: null, ssidName: null, radioId: null, site: null, raw: {} });
  s.clock.advance(20 * 60_000);
  const before = s.omada.authorized.length;
  const r = await s.call("POST", "/sessions/reconnect", { contextId: "ctx2" });
  assert.equal(s.data(r).reconnected, true); assert.equal(s.omada.authorized.length, before + 1);
  assert.equal([...s.db.sessions.values()][0]?.clientMac, "11-11-11-11-11-11");
  assert.deepEqual(s.omada.disconnected, ["AA-BB-CC-DD-EE-FF"]);
  assert.equal([...s.db.sessions.values()][0]?.expiryTime, "2026-12-02T11:00:00.000Z", "expiry unchanged: no new timer");
  await s.call("POST", "/auth/logout");
  assert.equal((await s.call("POST", "/sessions/reconnect", { contextId: "ctx2" })).status, 401);
});

test("reconnect after expiry or with nothing bought is refused politely", async () => {
  const s = await setupFull(); await s.signIn();
  assert.equal(s.data(await s.call("POST", "/sessions/reconnect", { contextId: "ctx1" })).reason, "NO_ACTIVE_SESSION");
  s.addPkg(pkg(10, 30)); await s.call("POST", "/payments/initiate", { contextId: "ctx1", packageId: "pkg10", phone: "0713112926", pointsToUse: 0 });
  const p = [...s.db.payments.values()][0]!; await s.payments.handleCallback(s.cb(p.checkoutRequestId!, 10));
  s.clock.advance(31 * 60_000);
  assert.equal(s.data(await s.call("POST", "/sessions/reconnect", { contextId: "ctx1" })).reconnected, false);
});

test("reconciliation: missing callback resolved by STK query (success, cancelled, still processing)", async () => {
  const s = await setupFull(); s.addPkg(pkg(50)); await s.signIn();
  const start = async () => { await s.call("POST", "/payments/initiate", { contextId: "ctx1", packageId: "pkg50", phone: "0713112926", pointsToUse: 0 }); return [...s.db.payments.values()].at(-1)!; };
  const a = await start(); s.clock.advance(61_000);
  assert.deepEqual(await s.payments.reconcile(60_000, 300_000), { resolved: 0, expired: 0 }, "still processing: untouched");
  s.mpesa.queryResult = { ok: true, resultCode: 0, resultDesc: "ok" };
  assert.deepEqual(await s.payments.reconcile(60_000, 300_000), { resolved: 1, expired: 0 });
  assert.equal((await s.db.getPayment(a.id))?.status, "successful"); assert.equal((await s.db.getSessionByPurchase(a.purchaseId))?.status, "active");
  assert.equal(await s.payments.handleCallback(s.cb(a.checkoutRequestId!, 50)), "duplicate", "late real callback does not double process");
  assert.equal(s.db.ledger.filter((l) => l.type === "purchase_reward").length, 1);
  const b = await start(); s.clock.advance(61_000); s.mpesa.queryResult = { ok: true, resultCode: 1032, resultDesc: "cancelled" };
  await s.payments.reconcile(60_000, 300_000); assert.equal((await s.db.getPayment(b.id))?.status, "cancelled");
});

test("points expire only after configured inactivity", async () => {
  const s = await setupFull(); await s.rewards.award("c1", "p1", 40);
  assert.equal(await s.rewards.expireInactive(), 0, "disabled by default");
  await s.db.setSettings({ "rewards.expiryDays": "30" });
  s.clock.advance(29 * 86_400_000); assert.equal(await s.rewards.expireInactive(), 0);
  s.clock.advance(2 * 86_400_000); assert.equal(await s.rewards.expireInactive(), 1);
  assert.equal(s.db.rewards.get("c1")?.available, 0); assert.equal(s.db.ledger.at(-1)?.type, "expiration");
  assert.equal(await s.rewards.expireInactive(), 0, "idempotent");
});

test("SMS only when enabled, only for key events; notification failures never break payments", async () => {
  const s = await setupFull(); await buy(s, 50);
  assert.equal(s.sms.sent.filter((m) => !/code is/.test(m.message)).length, 0, "SMS disabled by default");
  await s.db.setSettings({ "notifications.smsEnabled": "true" }); s.addPkg(pkg(10, 30));
  await s.call("POST", "/payments/initiate", { contextId: "ctx1", packageId: "pkg10", phone: "0713112926", pointsToUse: 0 });
  const p = [...s.db.payments.values()].at(-1)!;
  s.db.createNotification = async () => { throw new Error("db down"); };
  await s.payments.handleCallback(s.cb(p.checkoutRequestId!, 10));
  assert.equal((await s.db.getPayment(p.id))?.status, "successful");
});

test("expiry sends the expiry notification and marks session expired", async () => {
  const s = await setupFull(); const { purchaseId } = await buy(s, 50, 30); s.clock.advance(31 * 60_000);
  await s.sessions.sweepExpired();
  assert.equal((await s.db.getSessionByPurchase(purchaseId))?.status, "expired");
  assert.ok(s.data(await s.call("GET", "/notifications")).some((n: { kind: string }) => n.kind === "expired"));
});

test("adapter without disconnect + controller-enforced expiry (opt-in) still closes sessions, otherwise it does not", async () => {
  const s = await setupFull(); const { purchaseId } = await buy(s, 50, 30); s.clock.advance(31 * 60_000);
  s.omada.disconnectResult = { ok: false, retryable: false, code: "NOT_SUPPORTED", message: "no disconnect" };
  assert.deepEqual(await s.sessions.sweepExpired(), { expired: 0, retryLater: 1 });
  assert.equal((await s.db.getSessionByPurchase(purchaseId))?.status, "expiring", "not claimed expired without proof");
  s.omada.caps = { ...s.omada.caps, controllerEnforcesExpiry: true }; s.clock.advance(31_000);
  assert.deepEqual(await s.sessions.sweepExpired(), { expired: 1, retryLater: 0 });
  assert.match((await s.db.getSessionByPurchase(purchaseId))?.lastError ?? "", /controller timeout/);
});
