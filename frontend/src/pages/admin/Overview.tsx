import { useOverview } from "../../api/adminHooks.ts";
import { QueryState } from "../../components/ui/QueryState.tsx";
import { StatTile } from "../../components/ui/StatTile.tsx";
import { BarChart, LineChart } from "../../components/admin/Charts.tsx";
import { ksh } from "../../utils/format.ts";

export function Overview() {
  const q = useOverview();
  return (
    <>
      <h1 className="mb-6 text-3xl font-semibold tracking-tight">Overview</h1>
      <QueryState query={q}>
        {(o) => (
          <div className="space-y-6">
            <section aria-label="Revenue" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatTile label="Total revenue" value={ksh(o.revenue.total)} tone="accent" />
              <StatTile label="Today" value={ksh(o.revenue.today)} />
              <StatTile label="This week" value={ksh(o.revenue.week)} />
              <StatTile label="This month" value={ksh(o.revenue.month)} />
            </section>
            <section aria-label="Activity" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatTile label="Active clients" value={o.activeClients} tone="accent" />
              <StatTile label="Customers" value={o.totalCustomers} />
              <StatTile label="Total sessions" value={o.totalSessions} />
              <StatTile label="Expired sessions" value={o.expiredSessions} />
              <StatTile label="Successful transactions" value={o.successfulTransactions} />
              <StatTile label="Failed transactions" value={o.failedTransactions} tone={o.failedTransactions > 0 ? "danger" : undefined} />
              <StatTile label="Points earned" value={o.pointsEarned} />
              <StatTile label="Points redeemed" value={o.pointsRedeemed} />
              <StatTile label="Outstanding points" value={o.outstandingPoints} hint={`Liability ${ksh(o.outstandingValueKsh)}`} />
            </section>
            <div className="grid gap-4 lg:grid-cols-2">
              <BarChart data={o.revenueByDay} title="Revenue, last 14 days" />
              <LineChart data={o.pointsByDay} title="Star Points, last 14 days" />
            </div>
          </div>
        )}
      </QueryState>
    </>
  );
}
