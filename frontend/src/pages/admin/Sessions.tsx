import { useMemo, useState } from "react";
import type { AdminSessionRow, SessionScope } from "@starlink/shared";
import { useAdminSessions } from "../../api/adminHooks.ts";
import { QueryState } from "../../components/ui/QueryState.tsx";
import { StatTile } from "../../components/ui/StatTile.tsx";
import { Table } from "../../components/ui/Table.tsx";
import { inputCls } from "../../components/ui/styles.ts";
import { useNow } from "../../utils/useNow.ts";
import { formatTime, remaining } from "../../utils/format.ts";

const TABS: Array<{ id: SessionScope; label: string }> = [{ id: "live", label: "Live" }, { id: "expiring", label: "Ending soon" }, { id: "expired", label: "Ended" }];
const SOON = [5, 15, 30, 60];

export function Sessions() {
  const [scope, setScope] = useState<SessionScope>("live");
  const [soon, setSoon] = useState(15);
  const q = useAdminSessions(scope, soon);
  const now = useNow(30_000);
  // Correct for clock skew between this browser and the server using the time the server reported.
  const skew = useMemo(() => (q.data ? new Date(q.data.serverTime).getTime() - Date.now() : 0), [q.data]);
  const left = (r: AdminSessionRow) => (r.expiryTime ? remaining(r.expiryTime, now + skew) : "—");

  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-3xl font-semibold tracking-tight">Sessions</h1>
        <label className="text-sm text-dim">Ending soon means within
          <select className={`${inputCls} ml-2 !w-auto inline-block`} value={soon} onChange={(e) => setSoon(Number(e.target.value))}>
            {SOON.map((m) => <option key={m} value={m}>{m} min</option>)}
          </select>
        </label>
      </div>
      <QueryState query={q}>
        {(d) => (
          <div className="space-y-5">
            <div className="grid grid-cols-3 gap-3">
              <StatTile label="Live" value={d.counts.live} tone="accent" />
              <StatTile label="Ending soon" value={d.counts.expiring} {...(d.counts.expiring > 0 ? { tone: "danger" as const } : {})} />
              <StatTile label="Ended" value={d.counts.expired} />
            </div>
            <div role="tablist" aria-label="Session filter" className="flex gap-1">
              {TABS.map((t) => (
                <button key={t.id} role="tab" aria-selected={scope === t.id} onClick={() => setScope(t.id)}
                  className={`rounded-xl px-3 py-2 text-sm transition ${scope === t.id ? "bg-white/10 text-white" : "text-dim hover:bg-white/5"}`}>{t.label}</button>
              ))}
            </div>
            <Table caption="Sessions" rows={d.rows} rowKey={(r) => r.sessionId} empty="No sessions in this view."
              columns={[
                { key: "c", header: "Customer", render: (r) => <div><div>{r.name ?? r.phone ?? "Guest"}</div>{r.name && r.phone && <div className="text-xs text-dim">{r.phone}</div>}</div> },
                { key: "p", header: "Package", render: (r) => r.packageName },
                { key: "s", header: "Started", render: (r) => (r.startTime ? formatTime(r.startTime) : "—") },
                { key: "l", header: scope === "expired" ? "Ended" : "Remaining", render: (r) => scope === "expired" ? (r.expiryTime ? formatTime(r.expiryTime) : "—") : <span className={r.expiringSoon ? "font-medium text-[var(--danger)]" : ""}>{left(r)}</span> },
                { key: "t", header: "Status", render: (r) => <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs">{r.expiringSoon ? "ending soon" : r.status.replace(/_/g, " ")}</span> },
                { key: "m", header: "Device", render: (r) => <span className="font-mono text-xs">{r.clientMac}</span> },
              ]} />
            <p className="text-xs text-dim">Updates every 30 seconds while this tab is open. Session times come from our records. Whether the device is currently online comes from the Network page and only when the Omada adapter supports it.</p>
          </div>
        )}
      </QueryState>
    </>
  );
}
