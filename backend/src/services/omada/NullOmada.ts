import type { OmadaPort, OmadaResult } from "./OmadaPort.ts";

/**
 * Fail-closed placeholder used until a verified Omada adapter exists.
 * It NEVER pretends to authorize anyone: purchases stay paid, sessions end up 'failed' for admin follow-up.
 */
export class NullOmada implements OmadaPort {
  describe() { return { adapter: "none", configured: false, canDisconnect: false, controllerEnforcesExpiry: false }; }
  private fail = <T>(): OmadaResult<T> => ({ ok: false, retryable: false, code: "OMADA_NOT_CONFIGURED", message: "No verified Omada adapter is configured" });
  authenticate() { return Promise.resolve(this.fail<void>()); }
  getSites() { return Promise.resolve(this.fail<Array<{ id: string; name: string }>>()); }
  getAccessPoints() { return Promise.resolve(this.fail<Array<{ mac: string; name: string; model: string | null }>>()); }
  getClients() { return Promise.resolve(this.fail<never[]>()); }
  getClientSession() { return Promise.resolve(this.fail<null>()); }
  authorizeClient() { return Promise.resolve(this.fail<never>()); }
  disconnectClient() { return Promise.resolve(this.fail<void>()); }
}
