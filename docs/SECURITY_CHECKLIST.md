# Security checklist (tick each before launch)

## Secrets
- [ ] No secrets in `frontend/` or its build output (`grep -r` the dist for key names).
- [ ] `.env` is not committed; `.env.example` has names only.
- [ ] `JWT_SECRET` ≥ 32 random chars; `MPESA_CALLBACK_SECRET` random; both rotated if ever exposed.
- [ ] Appwrite API key scoped to this database only.

## Money and access
- [ ] Price, points, status and expiry are computed on the backend only (covered by tests).
- [ ] Access is granted only after verified payment or redemption.
- [ ] Callback URL secret path verified; a wrong secret returns 404.
- [ ] Callback amount/phone/checkoutRequestId matched against the stored payment.
- [ ] Duplicate callbacks and replays create no duplicate points or sessions.
- [ ] Reconciliation (STK Query) tested in sandbox.

## Auth
- [ ] Cookies are httpOnly, `Secure` in production; `SameSite` chosen deliberately.
- [ ] `PORTAL_ORIGIN` lists only your real origins (CSRF origin check).
- [ ] Admin password ≥ 12 chars; login rate limited; admin sessions expire in 8h.
- [ ] OTP: 5 min TTL, 30 s resend cooldown, 5 attempts, single use. `SMS_PROVIDER` is not `console`.

## Infrastructure
- [ ] HTTPS everywhere, HSTS at the proxy, backend not directly exposed.
- [ ] Single backend instance enforced.
- [ ] Logs contain no OTP codes, passwords or tokens.
- [ ] Backups enabled and a restore tested.
- [ ] Admin routes not discoverable via public links; consider an IP allow-list at the proxy.
