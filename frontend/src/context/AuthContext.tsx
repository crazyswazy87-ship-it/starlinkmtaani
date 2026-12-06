import { createContext, useContext, type ReactNode } from "react";
import type { CustomerProfile } from "@starlink/shared";
import { useMe } from "../api/accountHooks.ts";

interface AuthState { user: CustomerProfile | null; loading: boolean }
const Ctx = createContext<AuthState>({ user: null, loading: true });

export function AuthProvider({ children }: { children: ReactNode }) {
  const q = useMe();
  return <Ctx.Provider value={{ user: q.data ?? null, loading: q.isLoading }}>{children}</Ctx.Provider>;
}
export const useAuth = (): AuthState => useContext(Ctx);
