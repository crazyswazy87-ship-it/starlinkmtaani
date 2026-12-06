# Deployment

> Nothing here has been run against real Appwrite, Daraja or Omada. Treat every step as unverified until you have done it once in staging.

## Topology
- `frontend/` builds to static files (portal + `/admin`). Host on HTTPS, ideally on the same registrable domain as the API (e.g. `wifi.example.co.ke` and `api.example.co.ke`) so `SameSite=Lax` cookies work.
- `backend/` is one Node 22+ process. **Run exactly one instance**: the Appwrite adapter's locking is in-process and the rate limiter and workers are in memory.
- The Daraja callback needs a public HTTPS URL: `PUBLIC_API_URL/api/mpesa/callback/<MPESA_CALLBACK_SECRET>`.
- The Omada controller must be reachable from the backend (not necessarily from the internet).

## Steps
1. Create an Appwrite project and a server API key with database scopes. Fill `APPWRITE_*`.
2. `npm install` at the repo root. `npm run db:setup -w backend` creates collections, indexes and default settings.
3. Generate secrets: `openssl rand -hex 32` for `JWT_SECRET` and for `MPESA_CALLBACK_SECRET`.
4. Create the first admin: `ADMIN_EMAIL=... ADMIN_PASSWORD='12+ chars' npm run admin:create -w backend`.
5. Fill Daraja values. Start with `MPESA_ENV=sandbox`; move to `production` only after a real small payment succeeds end to end.
6. Set `SMS_PROVIDER=africastalking` and the `AT_*` values. `console` is refused in production because it logs OTP codes.
7. Leave `OMADA_BASE_URL` empty until `docs/OMADA_SETUP.md` is done. The server then runs fail-closed: payments work, customers show "activating", nobody is connected.
8. `npm run build -w frontend` with `VITE_API_URL` set; serve `dist/` behind HTTPS with an SPA fallback to `index.html`.
9. Run the backend under a process manager (systemd/pm2) with restart on failure and `NODE_ENV=production`, behind a TLS reverse proxy (`trust proxy` is set to 1 hop).
10. Work through `docs/HARDWARE_TEST_CHECKLIST.md` and `docs/SECURITY_CHECKLIST.md` before taking real customers.

## Daraja callback
Register nothing per-request: the callback URL is sent with each STK Push. Confirm in sandbox that the callback arrives, that a wrong secret in the path gets 404, and that the Reconcile worker resolves a payment whose callback you block.

## Backups and recovery
- Enable Appwrite database backups (or periodic export) at least daily; the ledger (`points_transactions`) and `payments` are the records that matter.
- If the process crashes between a ledger write and the balance update, the ledger is the source of truth; a balance reconciliation job is **not implemented**, so compare `customer_rewards.pointsBalance` with the ledger sum after any unclean shutdown.
- Restart is safe: workers resume, activation retries and payment reconciliation pick up unfinished work, and ledger reference ids make replays idempotent.
