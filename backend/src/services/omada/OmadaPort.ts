/**
 * Controller-agnostic contract. Concrete adapters (software controller, OC200, cloud)
 * implement this only AFTER their endpoints are verified against the real controller.
 * No adapter exists yet on purpose. See docs/ARCHITECTURE.md section 8.
 */
export interface PortalClientContext {
  clientMac: string;
  apMac: string | null;
  ssidName: string | null;
  radioId: number | null;
  site: string | null;
  /** Raw redirect params preserved exactly as received, for adapter-specific needs. */
  raw: Readonly<Record<string, string>>;
}

export interface AuthorizeRequest {
  client: PortalClientContext;
  durationSeconds: number;
  downloadKbps: number | null;
  uploadKbps: number | null;
  dataLimitMB: number | null;
}

export type OmadaResult<T> =
  | { ok: true; value: T }
  | { ok: false; retryable: boolean; code: string; message: string };

export interface OmadaClientSession {
  clientMac: string;
  authorized: boolean;
  ip: string | null;
  apMac: string | null;
  ssidName: string | null;
}

export interface OmadaCapabilities {
  adapter: string;
  /** True only when a verified adapter is installed and configured. */
  configured: boolean;
  /** Adapter can force-disconnect a client. */
  canDisconnect: boolean;
  /** Operator has confirmed on real hardware that the controller itself ends access at the authorized duration. */
  controllerEnforcesExpiry: boolean;
}

export interface OmadaPort {
  describe(): OmadaCapabilities;
  authenticate(): Promise<OmadaResult<void>>;
  getSites(): Promise<OmadaResult<Array<{ id: string; name: string }>>>;
  getAccessPoints(): Promise<OmadaResult<Array<{ mac: string; name: string; model: string | null }>>>;
  getClients(): Promise<OmadaResult<OmadaClientSession[]>>;
  getClientSession(clientMac: string): Promise<OmadaResult<OmadaClientSession | null>>;
  authorizeClient(req: AuthorizeRequest): Promise<OmadaResult<OmadaClientSession>>;
  disconnectClient(clientMac: string): Promise<OmadaResult<void>>;
}
