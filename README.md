# STARLINK MTAANI
Your Wi-Fi. Your Time. Your Connection.

Captive-portal Wi-Fi sales over M-Pesa with a Star Points rewards ledger, Omada authorization and an admin dashboard.

- `shared/` types, points math, pricing, API contracts
- `backend/` services, API dispatcher, Appwrite adapter, workers
- `frontend/` React + TypeScript portal and `/admin`
- `docs/` ARCHITECTURE, DEPLOYMENT, OMADA_SETUP, SECURITY_CHECKLIST, HARDWARE_TEST_CHECKLIST

Test: `npm test -w backend` and `npm test -w shared`. Frontend demo without a backend: `npm run dev -w frontend` (mock API; admin@example.com / admin123, OTP 123456).

**Status:** logic is tested with fakes; Daraja, Omada, Appwrite and the React build are untested. Read `docs/ARCHITECTURE.md` §12 before relying on anything.
