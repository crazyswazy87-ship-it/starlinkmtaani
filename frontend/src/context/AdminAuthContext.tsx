import { createContext, useContext, type ReactNode } from "react";
import type { AdminProfile } from "@starlink/shared";
import { useAdminMe } from "../api/adminHooks.ts";

interface State { admin: AdminProfile | null; loading: boolean }
const Ctx = createContext<State>({ admin: null, loading: true });

export function AdminAuthProvider({ children }: { children: ReactNode }) {
  const q = useAdminMe();
  return <Ctx.Provider value={{ admin: q.data ?? null, loading: q.isLoading }}>{children}</Ctx.Provider>;
}
export const useAdminAuth = (): State => useContext(Ctx);
