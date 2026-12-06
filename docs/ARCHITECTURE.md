# STARLINK MTAANI — Technical Architecture (v0.1)

Status legend used throughout: **[VERIFIED]** confirmed against documentation or hardware, **[UNVERIFIED]** from memory or documentation that must be checked against the real controller before coding, **[NEEDED]** information required from the business owner.

Nothing in this document has been tested against real Omada hardware or Daraja credentials yet.

---

## 1. System overview

Four runtime pieces, deployed separately:

| Piece | Tech | Host | Role |
|---|---|---|---|
| Captive portal + admin SPA | React, TS, Vite | Vercel / static host (HTTPS) | Customer UI and admin UI |
| API + workers | Node 22, TS, Express | VPS (persistent) | All business logic, secrets, schedulers |
| Data | Appwrite | Cloud or self-hosted | Database, auth, permissions |
| Network edge | TP-Link Omada Controller + APs | On-site or cloud controller | Captive redirect, client authorization |

External: Safaricom Daraja (STK Push and callbacks).

Principles:
1. The frontend is untrusted. It sends intent (package id, phone, points to use). The backend computes price, points, expiry.
2. Only a verified backend payment record or a valid redemption record can trigger Omada authorization.
3. Money and points are integers (KES, points). No floats.
4. Points balances change only through ledger inserts. The balance document is a cache of the ledger.
5. Expiry is driven by server timestamps and a server worker, never browser timers.

## 2. Communication diagram

```
 ┌──────────────┐  1. join SSID      ┌──────────────────────┐
 │ Customer     │ ─────────────────▶ │ Omada AP (SSID with  │
 │ phone        │                    │ External Portal)     │
 └──────┬───────┘                    └──────────┬───────────┘
        │                                       │ 2. unauthenticated client
        │                                       ▼
        │                            ┌──────────────────────┐
        │  3. HTTP redirect with     │ Omada Controller     │
        │◀── clientMac, apMac, ssid, │ (portal policy →     │
        │    radioId, site, t,       │ external portal URL) │
        │    redirectUrl [UNVERIFIED]└──────────▲───────────┘
        ▼                                       │
 ┌──────────────────────┐                       │ 9. authorize client
 │ Portal SPA (HTTPS)   │                       │    (hotspot operator
 │ keeps params in      │                       │     login + auth call)
 │ sessionStorage       │                       │
 └──────┬───────────────┘                       │
        │ 4. POST /portal/session (params)      │
        │ 5. POST /payments/initiate            │
        ▼                                       │
 ┌─────────────────────────────────────────────┴───┐      6. STK Push      ┌────────────┐
 │ Backend API (Node/TS on VPS)                    │ ───────────────────▶  │ Safaricom  │
 │  PaymentService  MpesaService  RewardsService   │                       │ Daraja     │
 │  SessionService  OmadaService  AuditService     │ ◀───────────────────  │            │
 │  Workers: expiry, reconciliation, activation    │   7. callback (HTTPS) └─────┬──────┘
 └──────┬──────────────────────────────────────────┘                             │
        │ 8. verified → create session → authorize                               ▼
        ▼                                                                  Customer PIN
 ┌──────────────┐
 │ Appwrite DB  │  (server API key lives only on the backend)
 └──────────────┘
```

Walled garden: the Omada portal policy must allow pre-auth access to the portal domain, the backend API domain, and any CDN or font hosts the portal uses. Safaricom domains are not needed by the client; STK Push is server-to-server. Pre-auth access is configured on the controller [NEEDED: confirm].

## 3. Customer purchase workflow

1. Client joins SSID. Omada redirects to `https://portal.<domain>/?clientMac=…&apMac=…&ssidName=…&radioId=…&site=…&t=…&redirectUrl=…` [UNVERIFIED: exact param names vary by controller version].
2. SPA stores the full parameter set and immediately calls `POST /api/portal/context`. The backend validates, stores a `portal_contexts` record (short TTL, e.g. 2 h) and returns an opaque `contextId`. From then on the SPA sends only `contextId`; raw MAC is never trusted from later requests.
3. SPA loads `GET /api/packages` (active packages only).
4. Customer picks a package and payment mode: M-Pesa, points, or split. The SPA sends `{contextId, packageId, phone, pointsToUse}`.
5. Backend: loads package, computes `price`, validates points balance, computes `mpesaAmount = price - pointsToUse`.
   - If `pointsToUse` is set: create a `redemptions` row in `reserved` state and write a `-points` ledger entry atomically (see section 4).
   - If `mpesaAmount == 0`: skip to step 9.
6. Create `payments` row `pending`, call Daraja STK Push, store `CheckoutRequestID` and `MerchantRequestID`, state becomes `initiated`.
7. Callback arrives at `POST /api/mpesa/callback/:secret`. Handler: validate source and shape, look up by `CheckoutRequestID`, compare amount to stored `mpesaAmount`, enforce idempotency with a unique `callbackReference` (`CheckoutRequestID`). Store `MpesaReceiptNumber`. Mark `successful` only on `ResultCode == 0` with matching amount.
8. If the callback is missing, a reconciliation worker runs STK Query for payments older than ~60 s in `initiated`, and marks `expired` or `reconciliation_required` after a timeout.
9. Verified payment (or full-points redemption) enqueues activation: create `wifi_sessions` row `payment_confirmed` → `activating`.
10. SessionService calls OmadaService.authorizeClient using the stored portal context. On success the session becomes `active`, with `startTime` and `expiryTime` set from the server clock. On failure it stays `activating` and the activation worker retries with backoff. The paid transaction is never discarded.
11. Points for the M-Pesa portion are awarded after step 7 verification (see section 4).
12. SPA polls `GET /api/sessions/:id` (or SSE). It shows "Payment received. We're activating your connection." until the backend reports `active`, then the connected page.

Expiry clock decision [NEEDED: owner decision]: start the clock at authorization success, not at payment. This is the fairer rule and is the default here.

## 4. Star Points workflow

Rates live in `system_settings` (defaults: earn 1 point per KSh 10, redeem 1 point = KSh 1, min redemption 20 points).

Earning:
- Trigger: payment transitions to `successful`, exactly once.
- `pointsEarned = floor(mpesaAmountPaid / earnUnitKsh)` computed on the backend. Points-paid portions are excluded.
- Ledger insert with unique `referenceId = "earn:" + paymentId`. A duplicate insert fails on the unique index, so a replayed callback cannot double-award.

Redemption:
- Validate `pointsToUse >= minRedemption`, `pointsToUse <= available`, and `pointsToUse * redeemValueKsh <= price`.
- Ledger insert `redeem:<redemptionId>` with the previous and new balance.
- Concurrency: Appwrite has no multi-document transactions on all deployments [UNVERIFIED for the chosen Appwrite version]. The safe pattern is a per-customer lock document (unique index on `customerId`) or a conditional update using the `updatedAt`/`version` field of `customer_rewards` with retry. The unique-reference ledger plus a monotonically increasing `version` on the balance document means two simultaneous requests cannot both spend the same points.
- Compensation: if payment fails, expires, or activation permanently fails, insert a `refund_reversal` ledger entry `restore:<redemptionId>` (unique), and mark the redemption `reversed`.

## 5. Session expiry workflow

Worker (every 30 s, single instance, or leader-elected if scaled):
1. Query `wifi_sessions` where `status == active` and `expiryTime <= now`.
2. Atomically claim each (set `status = expiring` with a version check) so a duplicate run skips it.
3. Call OmadaService.disconnectClient. Retry transient failures with backoff.
4. On confirmed success: `status = expired`, record the result. On permanent failure: keep `expiring`, alert in admin, retry.
5. Reconnection: a client that drops and rejoins gets redirected to the portal again. The portal context lookup finds an `active` session for the same phone-verified customer or same client MAC within the unexpired window, and re-authorizes for the remaining time only. Per the brief, MAC alone does not identify a customer; it matches a session only after the user confirms their phone or the session was bound to that device during purchase [NEEDED: owner decision on whether silent re-auth by MAC is acceptable].
6. Expired sessions require a new purchase.

## 6. Appwrite schema

Collections follow the brief, with these additions: `portal_contexts`, `activation_jobs` (optional), `promotions`, `notifications`, `otp_challenges`, `blocked_devices`, `webhook_events`.

Key indexes:
- `payments`: unique `checkoutRequestId`, unique `mpesaReceiptNumber` (sparse), index `customerId`, `transactionStatus`, `createdAt`.
- `points_transactions`: **unique `referenceId`**, index `customerId + createdAt`.
- `customer_rewards`: unique `customerId`.
- `wifi_sessions`: index `status + expiryTime` (expiry scan), `clientMac`, `customerId`.
- `users`: unique `phoneNumber`.
- `redemptions`: index `customerId`, `redemptionStatus`.
- `system_settings`: unique `settingName`.

Permissions: customer-facing collections are not directly readable by clients. All customer reads go through the backend API, which authenticates the customer and filters by customer ID. This is simpler and safer than per-document client permissions for payment and ledger data. Admin SPA also goes through the backend with role checks. Only `packages` (public active fields) may be exposed read-only.

Money fields: `price`, `amount` in whole KES (integer). Points in integers. Timestamps stored as ISO UTC; rendered in Africa/Nairobi.

## 7. Backend service structure

```
backend/src/
  config/        env parsing and validation (zod), constants
  routes/        thin route definitions
  controllers/   HTTP ↔ service mapping
  middleware/    auth, rbac, validate, rateLimit, errorHandler, requestId
  services/
    mpesa/       MpesaService (token cache, STK push, STK query, callback validation)
    omada/       OmadaPort interface + adapter(s) + OmadaService (retry, circuit breaker)
    payments/    PaymentService (state machine, idempotency)
    rewards/     RewardsService (ledger), RedemptionService
    sessions/    SessionService (state machine)
    customers/   CustomerService, OTP
    notifications/
    analytics/
    audit/
  workers/       expiry, reconciliation, activation-retry
  jobs/          scheduler wiring
  types/ utils/
shared/src/      types, constants, zod schemas, points math
```

Pure logic (points math, state transitions) lives in `shared` so it can be unit tested without any I/O.

## 8. Omada integration requirements

The adapter is behind an `OmadaPort` interface so controller-specific code is swappable. No endpoint is implemented until verified.

What is generally documented for the **External Portal Server** mode [UNVERIFIED for your version]:
- Controller redirects the client to the external portal URL with client and AP parameters.
- The portal server authenticates the client to the controller by logging in as a **hotspot operator** account and calling the controller's external-portal authorization endpoint with the client MAC, AP MAC, SSID, radio id, site, and an authorization time/duration.
- Endpoint paths, the presence of an `omadacId` path prefix, CSRF token handling, and time units differ between controller 3.x/4.x/5.x and between Software, Hardware (OC200/OC300) and Cloud controllers.
- Disconnect or unauthorize of a client is a separate call, and its availability depends on version. The Open API (OAuth client credentials) may cover client listing and some actions on newer controllers.

Therefore Phase 5 begins with a discovery step against your real controller: log in, capture the real requests the controller UI and portal flow make, read TP-Link's External Portal API document for your exact version, and implement only what responds as documented.

**[NEEDED] information from you:**
1. Controller type: Software controller (where hosted), OC200/OC300 hardware, or Omada Cloud.
2. Exact controller version (shown in the controller UI footer or About page).
3. AP model(s) and firmware.
4. Whether the controller is reachable from the VPS (public IP, port forward, VPN, or cloud URL) and its HTTPS port.
5. A hotspot operator account (and Open API client id/secret if you use it), created in the controller.
6. Site name, and the SSID that will carry the portal.
7. Whether you can set the portal to **External Portal Server**, and the portal URL it accepts (HTTPS required).
8. Whether any other network device (e.g. an ISP router) sits between the APs and the internet and could interfere with DNS or redirect.

Also required for M-Pesa **[NEEDED]**: Daraja app, shortcode (the portal screenshot shows Paybill 4165193 with account WIFI-GUEST, so confirm whether you use a Paybill or Till and whether STK Push is enabled on it), passkey, consumer key and secret, and a public HTTPS callback URL.

## 9. Deployment architecture

- `portal.<domain>`: static SPA on Vercel, HTTPS. Routes `/` (customer) and `/admin`.
- `api.<domain>`: Node backend on a VPS behind Caddy or Nginx with Let's Encrypt, PM2 or systemd, single worker process (or separate worker unit). Firewall allows 80/443 and SSH only.
- Appwrite Cloud (or self-hosted on a second host).
- Omada Controller reachable from the VPS (VPN or public HTTPS with IP allow-list).
- Daraja callback: `https://api.<domain>/api/mpesa/callback/<random-secret>`, additionally validated by shape, amount and CheckoutRequestID lookup. Safaricom does not sign callbacks, so source IP allow-listing (their published ranges, verified at deploy time) plus the secret path and STK Query confirmation provide defense in depth.
- Backups: Appwrite database export on a schedule, `.env` stored in a secret manager, tested restore procedure.

## 10. Observations on the reference screenshots

The two screenshots (a "Konekt Wifi" portal: package grid, then a pay step with a phone field) show a dark theme with green accent, a three-step indicator (Select, Pay, Connect), a 2-column package grid, and a pay screen with Paybill and account details alongside STK Push. These will inform the portal layout, while the brand will be STARLINK MTAANI with the Apple-style design direction from the brief. The brand name, logo and copy from the reference will not be copied.

The manual Paybill option raises a design point: a customer who pays manually bypasses the STK Push `CheckoutRequestID`. Supporting it requires C2B validation/confirmation URLs and matching on account number, which is extra scope. The default plan is STK Push only, with manual Paybill as an optional later phase [NEEDED: owner decision].

## 11. Open decisions

1. Expiry clock start: at authorization (recommended) or at payment.
2. Silent MAC-based re-authorization on reconnect, or phone confirmation each time.
3. STK Push only, or also manual Paybill/C2B.
4. Whether package prices can change while a pending payment exists (default: price is snapshotted on the payment row).
5. SMS provider for OTP (e.g. Africa's Talking) or OTP disabled at launch.
6. Appwrite Cloud vs self-hosted.

---

## 12. Build status (final for this build)

| Area | State |
|---|---|
| Shared points math, pricing, phone normaliser, API contracts | Done, 18 tests |
| Payments, rewards, sessions, auth/OTP, notifications, admin services, API dispatcher | Done, tested against in-memory fakes (92 backend tests) |
| MpesaService (OAuth, STK Push, STK Query) | Done, tested with mocked fetch. **Not run against Daraja** |
| Omada adapter (`OmadaExternalPortal`) | Written from the documented flow, config-driven, tested with mocked fetch. **Unverified on hardware** |
| Appwrite schema, setup script, `AppwriteDb` | Written, all `Db` methods implemented. **Not run**; single-instance only |
| `server.ts`, workers, `createAdmin` script | Written, backend files typecheck except these entry files (dependencies not installed here). **Not run** |
| Frontend portal + admin dashboard | Written, syntax and imports checked. **Not compiled or viewed in a browser** (no React types installed here); dev mock API included |
| SMS (Africa's Talking) | Written, **unverified** |
| Customer receipts (`/account/receipts`, `GET /api/account/receipts`) | Built on existing purchase, payment and session records. Own purchases only (customer id from the signed cookie). Backend tested. UI uncompiled |
| Admin live sessions board (`/admin/sessions`, `GET /api/admin/sessions`) | Active, ending-soon and ended sessions from our records, polled every 30 s while the tab is visible. Backend tested. UI uncompiled |
| Omada live status | Client list and AP inventory only if the adapter supports them. **AP online/offline is not available** through the portal authorization API; it needs the Omada Open API, which is not implemented |
| Docs | DEPLOYMENT, OMADA_SETUP, SECURITY_CHECKLIST, HARDWARE_TEST_CHECKLIST |

Not implemented: balance reconciliation job, multi-instance support, per-package speed/data enforcement via Omada.

Tests exercise service logic with fakes. They prove nothing about Daraja, Omada, Appwrite or React runtime behavior.
