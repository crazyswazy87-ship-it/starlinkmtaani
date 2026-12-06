/**
 * Omada "External Portal Server" adapter.
 *
 * STATUS: UNVERIFIED AGAINST REAL HARDWARE. Written from TP-Link's published external-portal flow:
 *   1. portal server logs in as a Hotspot Operator:  POST {base}[/{omadacId}]/api/v2/hotspot/login  {name, password}
 *      -> JSON {errorCode, result:{token}} plus a session cookie
 *   2. portal server authorizes a client:            POST {base}[/{omadacId}]/api/v2/hotspot/extPortal/auth?token=...
 *      body {clientMac, apMac, ssidName, radioId, site, time, authType: 4}
 * Paths, the omadacId prefix, the unit of `time`, and error codes differ across controller versions
 * (software 3.x/4.x/5.x, OC200/OC300, cloud). Everything version-sensitive is configurable below and MUST be
 * confirmed with docs/HARDWARE_TEST_CHECKLIST.md before this adapter is trusted in production.
 *
 * Known limits (by design, not bugs): this authorization call carries a duration only. Per-package speed limits and
 * data caps are NOT enforced through it. Use controller-side rate-limit profiles, or treat those package fields as informational.
 * No disconnect call is assumed: set `disconnect` only after you have captured a working request from your controller.
 * Inventory calls (sites, APs, clients) are not part of the hotspot-operator API and return NOT_SUPPORTED.
 */
import type { AuthorizeRequest, OmadaCapabilities, OmadaClientSession, OmadaPort, OmadaResult } from "./OmadaPort.ts";

export interface OmadaHttpResponse { ok: boolean; status: number; json(): Promise<unknown>; headers: { get(name: string): string | null; getSetCookie?: () => string[] } }
export type OmadaFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<OmadaHttpResponse>;

export interface OmadaConfig {
  baseUrl: string;                 // e.g. https://omada.example.com:8043 (no trailing slash)
  operatorUser: string;
  operatorPassword: string;
  /** "auto" reads omadacId from GET /api/info (controller 5.x). "none" uses no prefix (3.x/4.x). */
  omadacId: "auto" | "none";
  /** Unit the controller expects for `time`. Verify on hardware. */
  timeUnit: "microseconds" | "milliseconds" | "seconds";
  controllerEnforcesExpiry: boolean;
  /** Optional captured disconnect request. `{mac}` is substituted. Leave null if unknown. */
  disconnect: { method: "POST" | "DELETE"; path: string; body: Record<string, unknown> | null } | null;
}

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});
const UNIT = { microseconds: 1_000_000, milliseconds: 1_000, seconds: 1 } as const;

export class OmadaExternalPortal implements OmadaPort {
  private session: { token: string; cookie: string; prefix: string } | null = null;
  constructor(private readonly cfg: OmadaConfig, private readonly doFetch: OmadaFetch) {}

  describe(): OmadaCapabilities {
    return { adapter: "omada-external-portal (unverified)", configured: true, canDisconnect: this.cfg.disconnect !== null, controllerEnforcesExpiry: this.cfg.controllerEnforcesExpiry };
  }

  private fail<T>(retryable: boolean, code: string, message: string): OmadaResult<T> { return { ok: false, retryable, code, message }; }

  private async login(): Promise<OmadaResult<void>> {
    try {
      let prefix = "";
      if (this.cfg.omadacId === "auto") {
        const info = await this.doFetch(`${this.cfg.baseUrl}/api/info`, { method: "GET", headers: {} });
        const id = rec(rec(await info.json().catch(() => null))["result"])["omadacId"];
        if (typeof id === "string" && id) prefix = `/${id}`;
      }
      const res = await this.doFetch(`${this.cfg.baseUrl}${prefix}/api/v2/hotspot/login`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: this.cfg.operatorUser, password: this.cfg.operatorPassword }),
      });
      const j = rec(await res.json().catch(() => null));
      const token = rec(j["result"])["token"];
      if (!res.ok || j["errorCode"] !== 0 || typeof token !== "string") return this.fail(res.status >= 500, "LOGIN_FAILED", `Controller login failed (HTTP ${res.status}, errorCode ${String(j["errorCode"])})`);
      const cookies = res.headers.getSetCookie?.() ?? (res.headers.get("set-cookie") ? [res.headers.get("set-cookie") as string] : []);
      this.session = { token, prefix, cookie: cookies.map((c) => c.split(";")[0]).join("; ") };
      return { ok: true, value: undefined };
    } catch (e) { this.session = null; return this.fail(true, "NETWORK", e instanceof Error ? e.message : "Controller unreachable"); }
  }

  /** Runs a call with the operator session; on any failure re-logs-in once and retries (sessions expire). */
  private async withSession(call: (s: { token: string; cookie: string; prefix: string }) => Promise<OmadaResult<void>>): Promise<OmadaResult<void>> {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!this.session || attempt > 0) { const l = await this.login(); if (!l.ok) return l; }
      try { const r = await call(this.session as { token: string; cookie: string; prefix: string }); if (r.ok || !r.retryable) return r; if (attempt === 1) return r; }
      catch (e) { if (attempt === 1) return this.fail(true, "NETWORK", e instanceof Error ? e.message : "Controller unreachable"); }
    }
    return this.fail(true, "UNKNOWN", "unreachable");
  }

  authenticate(): Promise<OmadaResult<void>> { return this.login(); }

  async authorizeClient(req: AuthorizeRequest): Promise<OmadaResult<OmadaClientSession>> {
    const c = req.client;
    const body = { clientMac: c.clientMac, apMac: c.apMac, ssidName: c.ssidName, radioId: c.radioId, site: c.site, time: Math.max(1, Math.floor(req.durationSeconds)) * UNIT[this.cfg.timeUnit], authType: 4 };
    const r = await this.withSession(async (s) => {
      const res = await this.doFetch(`${this.cfg.baseUrl}${s.prefix}/api/v2/hotspot/extPortal/auth?token=${encodeURIComponent(s.token)}`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: s.cookie }, body: JSON.stringify(body) });
      const j = rec(await res.json().catch(() => null));
      if (res.ok && j["errorCode"] === 0) return { ok: true, value: undefined };
      return this.fail(true, "AUTHORIZE_FAILED", `Controller rejected authorization (HTTP ${res.status}, errorCode ${String(j["errorCode"])}, ${String(j["msg"] ?? "no message")})`);
    });
    return r.ok ? { ok: true, value: { clientMac: c.clientMac, authorized: true, ip: null, apMac: c.apMac, ssidName: c.ssidName } } : r;
  }

  async disconnectClient(clientMac: string): Promise<OmadaResult<void>> {
    const d = this.cfg.disconnect;
    if (!d) return this.fail(false, "NOT_SUPPORTED", "No verified disconnect request is configured for this controller");
    return this.withSession(async (s) => {
      const sep = d.path.includes("?") ? "&" : "?";
      const url = `${this.cfg.baseUrl}${s.prefix}${d.path.replace("{mac}", encodeURIComponent(clientMac))}${sep}token=${encodeURIComponent(s.token)}`;
      const body = d.body ? JSON.stringify(JSON.parse(JSON.stringify(d.body).replace("{mac}", clientMac))) : undefined;
      const res = await this.doFetch(url, { method: d.method, headers: { "Content-Type": "application/json", Cookie: s.cookie }, ...(body ? { body } : {}) });
      const j = rec(await res.json().catch(() => null));
      return res.ok && j["errorCode"] === 0 ? { ok: true, value: undefined } : this.fail(true, "DISCONNECT_FAILED", `Controller rejected disconnect (HTTP ${res.status}, errorCode ${String(j["errorCode"])})`);
    });
  }

  async getSites() { return this.fail<Array<{ id: string; name: string }>>(false, "NOT_SUPPORTED", "Site inventory is not available through the hotspot operator API"); }
  async getAccessPoints() { return this.fail<Array<{ mac: string; name: string; model: string | null }>>(false, "NOT_SUPPORTED", "AP inventory is not available through the hotspot operator API"); }
  async getClients() { return this.fail<OmadaClientSession[]>(false, "NOT_SUPPORTED", "Client inventory is not available through the hotspot operator API"); }
  async getClientSession() { return this.fail<OmadaClientSession | null>(false, "NOT_SUPPORTED", "Client lookup is not available through the hotspot operator API"); }
}
