# Omada setup (UNVERIFIED)

The Omada adapter (`OmadaExternalPortal.ts`) follows the documented External Portal flow but **has never been run against a controller**. Controller versions differ, so everything version-sensitive is configurable. Do not invent endpoints: confirm each item below against your controller's own API documentation and a captured browser session.

## Controller side
1. Create a **Hotspot Operator** account (site-scoped) for the backend: `OMADA_OPERATOR_USER` / `OMADA_OPERATOR_PASSWORD`.
2. Wireless Settings → create the guest SSID. Hotspot → Portal → **External Portal Server**, URL = the portal origin (the portal reads `clientMac`, `apMac`, `ssidName`, `radioId`, `site`, `t` from the redirect). 
3. Pre-authentication access: allow the portal host, the API host, and Safaricom/Daraja is **not** needed client-side (STK Push goes to the phone's SIM). Add any CDN hosts the portal uses.
4. Note whether the controller uses an `omadacId` path prefix (`OMADA_ID_MODE=auto` discovers it, `none` disables it).

## Backend configuration
| Variable | Meaning |
|---|---|
| `OMADA_BASE_URL` | Controller URL. Empty = fail-closed NullOmada. |
| `OMADA_TIME_UNIT` | Unit the `time` parameter of `extPortal/auth` expects: `microseconds` (documented default), `milliseconds`, `seconds`. **Verify on hardware.** |
| `OMADA_CONTROLLER_ENFORCES_EXPIRY` | `true` only if you proved the controller ends access when `time` elapses. Otherwise the backend must disconnect, and without a disconnect call it cannot end access. |
| `OMADA_DISCONNECT_METHOD/PATH/BODY` | A request you captured from the controller UI for kicking a client, with placeholders substituted by the adapter. Leave empty if unknown: disconnects are then reported as unsupported. |

## Known limits
- `extPortal/auth` authorizes by time only. **Speed limits and data caps on packages are not enforced** by this call; configure rate limits as controller profiles per SSID, or treat package speed/data as informational.
- Without a verified disconnect, early admin disconnects and refunds-of-access cannot take effect on the controller.
- Randomized MACs can change per SSID/reconnect; reconnect therefore requires OTP sign-in rather than silent MAC re-auth.
- Phone captive-network assistants use restricted mini-browsers that may drop cookies; test on iOS and Android.
