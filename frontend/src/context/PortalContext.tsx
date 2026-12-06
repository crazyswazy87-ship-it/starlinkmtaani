import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { PortalContextRequest, PortalContextResponse } from "@starlink/shared";
import { api } from "../api/client.ts";

interface PortalState { contextId: string | null; hasClient: boolean; ready: boolean }
const Ctx = createContext<PortalState>({ contextId: null, hasClient: false, ready: false });
const KEY = "sm.portal.ctx";

function readStored(): { contextId: string; hasClient: boolean } | null {
  try { const v = sessionStorage.getItem(KEY); return v ? JSON.parse(v) : null; } catch { return null; }
}

/**
 * Captures the Omada redirect query string once, hands it to the backend, and keeps only an opaque
 * contextId. The raw MAC is never reused from the browser for authorization decisions.
 */
export function PortalProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<PortalState>(() => {
    const s = readStored();
    return { contextId: s?.contextId ?? null, hasClient: s?.hasClient ?? false, ready: !!s };
  });

  useEffect(() => {
    const params: Record<string, string> = {};
    new URLSearchParams(window.location.search).forEach((v, k) => { params[k] = v; });
    // Dev preview only: pretend Omada redirected us here so the full flow can be viewed.
    if (Object.keys(params).length === 0 && import.meta.env.DEV && import.meta.env.VITE_USE_MOCK === "true") params["clientMac"] = "AA-BB-CC-DD-EE-FF";
    if (Object.keys(params).length === 0) { setState((s) => ({ ...s, ready: true })); return; }
    const body: PortalContextRequest = { params };
    api<PortalContextResponse>("/portal/context", { method: "POST", body })
      .then((r) => {
        try { sessionStorage.setItem(KEY, JSON.stringify(r)); } catch { /* private mode */ }
        setState({ contextId: r.contextId, hasClient: r.hasClient, ready: true });
        window.history.replaceState({}, "", window.location.pathname); // keep MAC out of the address bar
      })
      .catch(() => setState((s) => ({ ...s, ready: true })));
  }, []);

  return <Ctx.Provider value={state}>{children}</Ctx.Provider>;
}
export const usePortal = () => useContext(Ctx);
