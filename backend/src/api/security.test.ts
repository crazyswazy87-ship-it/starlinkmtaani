import { test } from "node:test";
import assert from "node:assert/strict";
import { setupFull, ORIGIN } from "../testing/full.ts";

test("CSRF: state-changing request without or with wrong Origin is refused", async () => {
  const s = await setupFull();
  assert.equal(s.code(await s.call("POST", "/auth/otp/request", { phone: "0713112926" }, { origin: null })), "CSRF");
  assert.equal(s.code(await s.call("POST", "/auth/otp/request", { phone: "0713112926" }, { origin: "https://evil.example" })), "CSRF");
  assert.equal((await s.call("POST", "/auth/otp/request", { phone: "0713112926" }, { origin: ORIGIN })).status, 200);
});

test("M-Pesa callback is exempt from CSRF but needs the secret", async () => {
  const s = await setupFull();
  const body = { Body: { stkCallback: { MerchantRequestID: "m", CheckoutRequestID: "c", ResultCode: 1, ResultDesc: "x" } } };
  assert.equal((await s.call("POST", "/mpesa/callback/cbsecret", body, { origin: null })).status, 200);
  assert.equal((await s.call("POST", "/mpesa/callback/nope", body, { origin: null })).status, 404);
  assert.equal((await s.call("POST", "/mpesa/callback/cbsecret", { junk: 1 }, { origin: null })).status, 400);
});

test("unknown routes 404, wrong method 405", async () => {
  const s = await setupFull();
  assert.equal((await s.call("GET", "/nope")).status, 404);
  assert.equal((await s.call("DELETE", "/packages")).status, 405);
});

test("every admin route refuses unauthenticated callers", async () => {
  const s = await setupFull();
  const paths: Array<[string, string]> = [["GET", "/admin/overview"], ["GET", "/admin/packages"], ["POST", "/admin/packages"], ["GET", "/admin/customers"], ["GET", "/admin/transactions"], ["GET", "/admin/network"], ["GET", "/admin/rewards"], ["PUT", "/admin/settings"], ["GET", "/admin/audit"], ["POST", "/admin/customers/x/adjust-points"], ["POST", "/admin/sessions/x/disconnect"], ["DELETE", "/admin/devices/AA"], ["GET", "/admin/me"]];
  for (const [m, p] of paths) assert.equal((await s.call(m, p, {})).status, 401, `${m} ${p}`);
});

test("admin login: success sets cookie; wrong password and unknown email look identical", async () => {
  const s = await setupFull();
  const bad1 = await s.call("POST", "/admin/login", { email: "admin@example.com", password: "nope" });
  const bad2 = await s.call("POST", "/admin/login", { email: "ghost@example.com", password: "nope" });
  assert.deepEqual(bad1.body, bad2.body); assert.equal(bad1.status, 401);
  const ok = await s.call("POST", "/admin/login", { email: "ADMIN@example.com", password: "correct horse battery" });
  assert.equal(ok.status, 200); assert.ok(s.cookies["sm_admin"]);
  assert.equal(s.data(await s.call("GET", "/admin/me")).email, "admin@example.com");
});

test("admin login is rate limited per email+ip, then recovers", async () => {
  const s = await setupFull();
  for (let i = 0; i < 5; i++) assert.equal((await s.call("POST", "/admin/login", { email: "admin@example.com", password: "bad" })).status, 401);
  assert.equal((await s.call("POST", "/admin/login", { email: "admin@example.com", password: "correct horse battery" })).status, 429);
  s.advanceLimiter(16 * 60_000);
  assert.equal((await s.call("POST", "/admin/login", { email: "admin@example.com", password: "correct horse battery" })).status, 200);
});

test("deactivated admin loses access immediately", async () => {
  const s = await setupFull(); await s.call("POST", "/admin/login", { email: "admin@example.com", password: "correct horse battery" });
  assert.equal((await s.call("GET", "/admin/overview")).status, 200);
  await s.db.updateUser("admin1", { accountStatus: "blocked" });
  assert.equal((await s.call("GET", "/admin/overview")).status, 401);
});

test("malformed bodies give 400, never 500", async () => {
  const s = await setupFull();
  assert.equal((await s.call("POST", "/payments/initiate", "garbage")).status, 400);
  assert.equal((await s.call("POST", "/auth/otp/verify", { phone: 5, code: {} })).status, 400);
  await s.call("POST", "/admin/login", { email: "admin@example.com", password: "correct horse battery" });
  assert.equal((await s.call("POST", "/admin/packages", { name: "x" })).status, 400);
});

test("OTP endpoint is rate limited per ip", async () => {
  const s = await setupFull();
  for (let i = 0; i < 5; i++) await s.call("POST", "/auth/otp/request", { phone: `07131129${20 + i}` });
  assert.equal(s.code(await s.call("POST", "/auth/otp/request", { phone: "0713112999" })), "RATE_LIMITED");
});
