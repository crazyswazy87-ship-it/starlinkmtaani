import { test } from "node:test";
import assert from "node:assert/strict";
import { hashPassword, verifyPassword, randomCode } from "./crypto.ts";
import { TokenService, parseCookies } from "./TokenService.ts";
import { setupFull, SECRET } from "../../testing/full.ts";

test("password hashing: verifies, rejects wrong, never stores plaintext", async () => {
  const h = await hashPassword("s3cret-pass", 1000);
  assert.ok(h.startsWith("pbkdf2$1000$") && !h.includes("s3cret"));
  assert.equal(await verifyPassword("s3cret-pass", h), true);
  assert.equal(await verifyPassword("wrong", h), false);
  assert.equal(await verifyPassword("anything", null), false);
});
test("two hashes of the same password differ (salted)", async () => { assert.notEqual(await hashPassword("a", 1000), await hashPassword("a", 1000)); });

test("tokens: valid, tampered, expired, wrong role, wrong secret", async () => {
  let now = new Date("2026-12-02T10:00:00Z"); const clock = () => now;
  const ts = new TokenService(SECRET, clock);
  const tok = await ts.sign("u1", "customer", 60);
  assert.equal((await ts.verify(tok, "customer"))?.sub, "u1");
  assert.equal(await ts.verify(tok, "admin"), null);
  assert.equal(await ts.verify(tok.slice(0, -2) + "xx", "customer"), null);
  const forgedBody = btoa(JSON.stringify({ sub: "u2", role: "admin", exp: 9999999999 })).replace(/=+$/, "");
  assert.equal(await ts.verify(tok.replace(/^[^.]+/, forgedBody), "admin"), null);
  assert.equal(await new TokenService("y".repeat(40), clock).verify(tok, "customer"), null);
  now = new Date(now.getTime() + 61_000);
  assert.equal(await ts.verify(tok, "customer"), null);
  assert.equal(await ts.verify(undefined, "customer"), null);
  assert.throws(() => new TokenService("short", clock));
});
test("cookie parser", () => assert.deepEqual(parseCookies("a=1; b=x%20y; bad"), { a: "1", b: "x y" }));
test("otp codes are 6 digits", () => { for (let i = 0; i < 50; i++) assert.match(randomCode(), /^\d{6}$/); });

test("OTP flow: request, verify, cookie session, /me, logout", async () => {
  const s = await setupFull();
  assert.equal(s.data(await s.call("GET", "/me")), null);
  const r = await s.call("POST", "/auth/otp/request", { phone: "0713 112 926" });
  assert.equal(r.status, 200); assert.equal(s.sms.sent[0]?.phone, "254713112926");
  const v = await s.call("POST", "/auth/otp/verify", { phone: "0713112926", code: s.sms.lastCode() });
  assert.equal(v.status, 200); assert.ok(s.cookies["sm_session"]);
  assert.equal(s.data(await s.call("GET", "/me")).phone, "254713112926");
  await s.call("POST", "/auth/logout");
  assert.equal(s.data(await s.call("GET", "/me")), null);
  assert.equal((await s.call("GET", "/account")).status, 401);
});

test("OTP: wrong code, attempt limit, expiry, reuse, cooldown", async () => {
  const s = await setupFull();
  await s.call("POST", "/auth/otp/request", { phone: "0713112926" });
  const good = s.sms.lastCode(); const wrong = good === "000000" ? "111111" : "000000";
  assert.equal(s.code(await s.call("POST", "/auth/otp/verify", { phone: "0713112926", code: wrong })), "INVALID");
  assert.equal(s.code(await s.call("POST", "/auth/otp/request", { phone: "0713112926" })), "COOLDOWN");
  for (let i = 0; i < 4; i++) await s.call("POST", "/auth/otp/verify", { phone: "0713112926", code: wrong });
  assert.equal(s.code(await s.call("POST", "/auth/otp/verify", { phone: "0713112926", code: good })), "TOO_MANY_ATTEMPTS", "correct code refused after 5 tries");
  s.clock.advance(31_000); s.advanceLimiter(11 * 60_000);
  await s.call("POST", "/auth/otp/request", { phone: "0713112926" }); const c2 = s.sms.lastCode();
  s.clock.advance(6 * 60_000);
  assert.equal(s.code(await s.call("POST", "/auth/otp/verify", { phone: "0713112926", code: c2 })), "EXPIRED");
  s.clock.advance(31_000); await s.call("POST", "/auth/otp/request", { phone: "0713112926" }); const c3 = s.sms.lastCode();
  assert.equal((await s.call("POST", "/auth/otp/verify", { phone: "0713112926", code: c3 })).status, 200);
  assert.equal(s.code(await s.call("POST", "/auth/otp/verify", { phone: "0713112926", code: c3 })), "INVALID", "code is single use");
});

test("OTP: bad phone rejected, blocked customer cannot sign in", async () => {
  const s = await setupFull();
  assert.equal(s.code(await s.call("POST", "/auth/otp/request", { phone: "123" })), "BAD_PHONE");
  await s.signIn(); const id = s.data(await s.call("GET", "/me")).id;
  await s.call("POST", "/auth/logout"); await s.db.updateUser(id, { accountStatus: "blocked" });
  s.clock.advance(31_000);
  assert.equal(s.code(await s.signIn()), "BLOCKED");
});

test("a blocked customer's existing cookie stops working", async () => {
  const s = await setupFull(); await s.signIn(); const id = s.data(await s.call("GET", "/me")).id;
  await s.db.updateUser(id, { accountStatus: "blocked" });
  assert.equal((await s.call("GET", "/account")).status, 401);
});

test("customer cookie cannot be used as admin", async () => {
  const s = await setupFull(); await s.signIn();
  assert.equal((await s.call("GET", "/admin/overview")).status, 401);
  s.cookies["sm_admin"] = s.cookies["sm_session"] as string;
  assert.equal((await s.call("GET", "/admin/overview")).status, 401);
});
