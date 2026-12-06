import { NavLink, Navigate, Outlet } from "react-router-dom";
import { BarChart3, Gift, History, LogOut, Package, Radio, Receipt, Settings, Users, Wifi } from "lucide-react";
import { useAdminAuth } from "../../context/AdminAuthContext.tsx";
import { useAdminLogout } from "../../api/adminHooks.ts";
import { btnGhost } from "../ui/styles.ts";

const NAV = [
  { to: "/admin", label: "Overview", icon: BarChart3, end: true },
  { to: "/admin/packages", label: "Packages", icon: Package },
  { to: "/admin/customers", label: "Customers", icon: Users },
  { to: "/admin/sessions", label: "Sessions", icon: Radio },
  { to: "/admin/transactions", label: "Transactions", icon: Receipt },
  { to: "/admin/network", label: "Network", icon: Wifi },
  { to: "/admin/rewards", label: "Rewards", icon: Gift },
  { to: "/admin/settings", label: "Settings", icon: Settings },
  { to: "/admin/audit", label: "Audit log", icon: History },
] as const;

export function AdminLayout() {
  const { admin, loading } = useAdminAuth();
  const logout = useAdminLogout();
  if (loading) return <div className="grid min-h-dvh place-items-center text-dim" aria-busy="true">Loading…</div>;
  if (!admin) return <Navigate to="/admin/login" replace />;
  return (
    <div className="min-h-dvh lg:flex">
      <div className="aurora" />
      <aside className="border-b border-white/10 backdrop-blur-xl lg:sticky lg:top-0 lg:h-dvh lg:w-60 lg:shrink-0 lg:border-b-0 lg:border-r" style={{ background: "rgba(5,7,13,.55)" }}>
        <div className="flex items-center justify-between px-5 py-4 lg:block">
          <div className="font-semibold tracking-wide">STARLINK <span className="text-accent">MTAANI</span><div className="text-xs font-normal text-dim">Admin</div></div>
          <button className={`${btnGhost} lg:mt-4 lg:w-full`} onClick={() => logout.mutate()}><LogOut size={14} className="mr-1 inline" />Sign out</button>
        </div>
        <nav aria-label="Admin" className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-col lg:overflow-visible">
          {NAV.map(({ to, label, icon: Icon, ...rest }) => (
            <NavLink key={to} to={to} end={"end" in rest} className={({ isActive }) => `flex shrink-0 items-center gap-2 rounded-xl px-3 py-2 text-sm transition ${isActive ? "bg-white/10 text-white" : "text-dim hover:bg-white/5 hover:text-white"}`}>
              <Icon size={16} />{label}
            </NavLink>
          ))}
        </nav>
      </aside>
      <main className="min-w-0 flex-1 px-4 py-6 sm:px-8"><div className="mx-auto max-w-6xl"><Outlet /></div></main>
    </div>
  );
}
