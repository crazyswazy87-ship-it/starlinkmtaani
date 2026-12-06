# STARLINK MTAANI — Customer Portal (React + TypeScript)

```bash
npm install
npm run dev        # http://localhost:5173 with a dev-only mock API (see .env.development)
npm run typecheck
npm run build      # production build; mock API is excluded
```

Keep the `shared/` folder next to this one: it holds the types and points logic used by both portal and backend.

For production set `VITE_API_URL` to your backend and serve over HTTPS.
