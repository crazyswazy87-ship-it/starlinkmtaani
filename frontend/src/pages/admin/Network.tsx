import { useNetwork } from "../../api/adminHooks.ts";
import { QueryState } from "../../components/ui/QueryState.tsx";
import { StatTile } from "../../components/ui/StatTile.tsx";
import { Table } from "../../components/ui/Table.tsx";

export function Network() {
  const q = useNetwork();
  return (
    <>
      <h1 className="mb-6 text-3xl font-semibold tracking-tight">Network</h1>
      <QueryState query={q}>
        {(n) => (
          <div className="space-y-6">
            <section className="glass p-5" aria-label="Controller status">
              <div className="flex flex-wrap items-center gap-3">
                <span className={`h-3 w-3 rounded-full ${n.controller.status === "connected" ? "bg-accent" : "bg-[var(--danger)]"}`} aria-hidden />
                <h2 className="font-semibold">Omada controller: {n.controller.status.replace(/_/g, " ")}</h2>
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs">adapter: {n.controller.adapter}</span>
              </div>
              <p className="mt-2 text-sm text-dim">{n.controller.message}</p>
              {!n.controller.configured && <p role="alert" className="mt-3 text-sm text-[var(--danger)]">No verified Omada adapter is configured. Paid customers cannot be connected until one is set up (see docs/OMADA_SETUP.md).</p>}
            </section>
            <section className="grid grid-cols-3 gap-3" aria-label="Health">
              <StatTile label="Active sessions" value={n.health.activeSessions} tone="accent" />
              <StatTile label="Stuck activating" value={n.health.stuckActivating} tone={n.health.stuckActivating > 0 ? "danger" : undefined} />
              <StatTile label="Failed sessions" value={n.health.failedSessions} tone={n.health.failedSessions > 0 ? "danger" : undefined} />
            </section>
            <div className="grid gap-6 lg:grid-cols-2">
              <div><h2 className="mb-2 font-semibold">Sites</h2><Table caption="Sites" rows={n.sites} rowKey={(r) => r.id} empty="No sites reported." columns={[{ key: "n", header: "Name", render: (r) => r.name }, { key: "i", header: "ID", render: (r) => <span className="font-mono text-xs">{r.id}</span> }]} /></div>
              <div><h2 className="mb-2 font-semibold">Access points</h2><Table caption="Access points" rows={n.accessPoints} rowKey={(r) => r.mac} empty="No access points reported. Live AP online/offline status is not available through the portal authorization API." columns={[{ key: "n", header: "Name", render: (r) => r.name }, { key: "m", header: "MAC", render: (r) => <span className="font-mono text-xs">{r.mac}</span> }, { key: "mo", header: "Model", render: (r) => r.model ?? "—" }]} /></div>
            </div>
            <div><h2 className="mb-2 font-semibold">Connected clients</h2><Table caption="Clients" rows={n.clients} rowKey={(r) => r.mac} empty="No clients reported." columns={[{ key: "m", header: "MAC", render: (r) => <span className="font-mono text-xs">{r.mac}</span> }, { key: "ip", header: "IP", render: (r) => r.ip ?? "—" }, { key: "s", header: "SSID", render: (r) => r.ssid ?? "—" }, { key: "a", header: "Authorization", render: (r) => <span className={r.authorized ? "text-accent" : "text-dim"}>{r.authorized ? "Authorized" : "Not authorized"}</span> }]} /></div>
            <div><h2 className="mb-2 font-semibold">Failed authorization requests</h2><Table caption="Failed authorizations" rows={n.failedAuthorizations} rowKey={(r) => r.sessionId} empty="No failed authorizations." columns={[{ key: "m", header: "Client", render: (r) => <span className="font-mono text-xs">{r.clientMac}</span> }, { key: "s", header: "Status", render: (r) => r.status }, { key: "a", header: "Attempts", render: (r) => r.attempts }, { key: "e", header: "Last error", render: (r) => <span className="text-xs text-dim">{r.error ?? "—"}</span> }]} /></div>
          </div>
        )}
      </QueryState>
    </>
  );
}
