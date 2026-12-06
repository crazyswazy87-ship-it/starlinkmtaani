# Hardware / integration test checklist

Record results with date, controller version and device. Do not claim a feature works until its row passes.

## Omada
- [ ] Redirect to portal carries `clientMac`, `apMac`, `ssidName`, `radioId`, `site`.
- [ ] Operator login succeeds; `extPortal/auth` returns success.
- [ ] **Time unit**: authorize 2 minutes; confirm the client stays online ~2 minutes (not 2 ms or 33 hours). Set `OMADA_TIME_UNIT` accordingly.
- [ ] Error codes recorded for: bad MAC, expired login, controller unreachable.
- [ ] **Expiry enforcement**: does the controller cut access at `time`? Set `OMADA_CONTROLLER_ENFORCES_EXPIRY` only if yes.
- [ ] Disconnect request captured and tested; client is actually kicked.
- [ ] Speed/data limits: confirm what is and is not enforced.
- [ ] Reconnect after Wi-Fi toggle, AP roam, and phone reboot.
- [ ] MAC randomization on iOS and Android (private address on/off).

## Daraja
- [ ] STK prompt arrives; PIN success → session active within seconds.
- [ ] Cancel, wrong PIN, timeout, insufficient funds each end in a sensible customer state.
- [ ] Blocked callback → reconciliation resolves it.
- [ ] Late success after expiry lands in `reconciliation_required` and shows in admin.
- [ ] Production: one real KSh payment end to end, then check the receipt vs. paybill statement.

## Rewards and accounts
- [ ] Earn on purchase; redeem full and split; below-minimum rejected; ledger sums match balance.
- [ ] OTP sign-in via real SMS; reconnect with remaining time only.

## Portal
- [ ] Works in iOS and Android captive-network mini-browsers (cookies, redirects).
- [ ] Admin dashboard on desktop and phone.
