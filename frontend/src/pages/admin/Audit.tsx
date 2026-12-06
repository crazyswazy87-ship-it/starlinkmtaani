import { useAudit } from "../../api/adminHooks.ts";
import { QueryState } from "../../components/ui/QueryState.tsx";
import { Table } from "../../components/ui/Table.tsx";
import { formatTime } from "../../utils/format.ts";

export function Audit() {
  const q = useAudit();
  return (
    <>
      <h1 className="mb-6 text-3xl font-semibold tracking-tight">Audit log</h1>
      <QueryState query={q} isEmpty={(d) => d.length === 0} emptyMessage="No audited actions yet.">
        {(rows) => <Table caption="Audit log" rows={rows} rowKey={(r) => r.id} columns={[
          { key: "t", header: "When", render: (r) => formatTime(r.timestamp) },
          { key: "a", header: "Action", render: (r) => <span className="font-mono text-xs">{r.action}</span> },
          { key: "e", header: "Entity", render: (r) => `${r.entityType} ${r.entityId.slice(0, 8)}` },
          { key: "who", header: "By", render: (r) => <span className="font-mono text-xs">{r.actorId.slice(0, 8)}</span> },
          { key: "d", header: "Details", render: (r) => <span className="text-xs text-dim">{r.details ?? ""}</span> },
        ]} />}
      </QueryState>
    </>
  );
}
