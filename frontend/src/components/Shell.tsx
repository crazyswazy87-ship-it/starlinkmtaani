import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Gift, User } from "lucide-react";
import { useBranding, DEFAULT_BRANDING } from "../api/accountHooks.ts";
import { useAuth } from "../context/AuthContext.tsx";
import { NotificationBell } from "./NotificationBell.tsx";

export function Shell({ children }: { children: ReactNode }) {
  const { data } = useBranding();
  const brand = data ?? DEFAULT_BRANDING;
  const { user } = useAuth();
  const [first, ...rest] = brand.businessName.split(" ");
  return (
    <>
      <div className="aurora" />
      <header className="sticky top-0 z-10 border-b border-white/10 backdrop-blur-xl" style={{ background: "rgba(5,7,13,.55)" }}>
        <div className="mx-auto flex max-w-xl items-center justify-between px-5 py-3">
          <Link to="/" className="font-semibold tracking-wide">{first} <span className="text-accent">{rest.join(" ")}</span></Link>
          <nav aria-label="Main" className="flex items-center gap-3 text-sm text-dim">
            <Link to="/rewards" className="flex items-center gap-1 hover:text-white"><Gift size={16} />Rewards</Link>
            <Link to={user ? "/account" : "/signin"} className="flex items-center gap-1 hover:text-white"><User size={16} />{user ? "Account" : "Sign in"}</Link>
            {user && <NotificationBell />}
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-xl px-5 pb-16 pt-8">{children}</main>
    </>
  );
}
