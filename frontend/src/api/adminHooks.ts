import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AdminCustomerDetail, AdminSessionsResponse, SessionScope, AdminCustomerRow, AdminLoginRequest, AdminPackageInput, AdminProfile, AdminSettings, AdminSettingsInput,
  AdminTransactionRow, AdjustPointsRequest, AuditEntry, AwardBonusRequest, BlockDeviceRequest, BlockedDevice, ExtendSessionRequest,
  InternetPackage, NetworkOverview, OverviewStats, Promotion, PromotionInput, RewardAdminSettings, RewardsOverview,
} from "@starlink/shared";
import { api, isUnauthorized } from "./client.ts";

const K = "admin";
/** `refetchMs` polls only while the tab is visible (react-query pauses background polling by default). */
const useAdminGet = <T,>(key: readonly unknown[], path: string, enabled = true, refetchMs?: number) =>
  useQuery({ queryKey: [K, ...key], enabled, ...(refetchMs ? { refetchInterval: refetchMs } : {}), queryFn: () => api<T>(path) });

/** Every admin mutation refreshes all admin queries. Simple and always consistent. */
function useAdminMutation<V, R>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: [K] }) });
}

export const useAdminMe = () =>
  useQuery({
    queryKey: [K, "me"], retry: false,
    queryFn: async (): Promise<AdminProfile | null> => {
      try { return await api<AdminProfile>("/admin/me"); } catch (e) { if (isUnauthorized(e) || (e instanceof Error && "status" in e && (e as { status: number }).status === 403)) return null; throw e; }
    },
  });
export const useAdminLogin = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (b: AdminLoginRequest) => api<AdminProfile>("/admin/login", { method: "POST", body: b }), onSuccess: (p) => { qc.setQueryData([K, "me"], p); } });
};
export const useAdminLogout = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: () => api<Record<string, never>>("/admin/logout", { method: "POST" }), onSuccess: () => { qc.clear(); qc.setQueryData([K, "me"], null); } });
};

export const useOverview = () => useAdminGet<OverviewStats>(["overview"], "/admin/overview");

export const useAdminPackages = () => useAdminGet<InternetPackage[]>(["packages"], "/admin/packages");
export const useSavePackage = () =>
  useAdminMutation(({ id, input }: { id?: string | undefined; input: AdminPackageInput }) =>
    id ? api<InternetPackage>(`/admin/packages/${id}`, { method: "PUT", body: input }) : api<InternetPackage>("/admin/packages", { method: "POST", body: input }));
export const useDeletePackage = () =>
  useAdminMutation((id: string) => api<{ deleted: boolean; deactivated: boolean }>(`/admin/packages/${id}`, { method: "DELETE" }));

export const useAdminCustomers = (q: string) =>
  useAdminGet<AdminCustomerRow[]>(["customers", q], `/admin/customers?q=${encodeURIComponent(q)}`);
export const useAdminCustomer = (id: string | null) =>
  useAdminGet<AdminCustomerDetail>(["customer", id], `/admin/customers/${id ?? ""}`, id !== null);
export const useAdjustPoints = () =>
  useAdminMutation(({ id, ...b }: AdjustPointsRequest & { id: string }) => api<{ newBalance: number }>(`/admin/customers/${id}/adjust-points`, { method: "POST", body: b }));
export const useDisconnectSession = () =>
  useAdminMutation((id: string) => api<Record<string, never>>(`/admin/sessions/${id}/disconnect`, { method: "POST" }));
export const useExtendSession = () =>
  useAdminMutation(({ id, ...b }: ExtendSessionRequest & { id: string }) => api<{ expiryTime: string }>(`/admin/sessions/${id}/extend`, { method: "POST", body: b }));
export const useBlockDevice = () =>
  useAdminMutation((b: BlockDeviceRequest) => api<Record<string, never>>("/admin/devices/block", { method: "POST", body: b }));
export const useUnblockDevice = () =>
  useAdminMutation((mac: string) => api<Record<string, never>>(`/admin/devices/${encodeURIComponent(mac)}`, { method: "DELETE" }));
export const useBlockedDevices = () => useAdminGet<BlockedDevice[]>(["blocked"], "/admin/devices/blocked");

export interface TxFilters { from: string; to: string; status: string; packageId: string; phone: string; method: string }
export const EMPTY_TX_FILTERS: TxFilters = { from: "", to: "", status: "", packageId: "", phone: "", method: "" };
export const useTransactions = (f: TxFilters) => {
  const sp = new URLSearchParams();
  (Object.keys(f) as Array<keyof TxFilters>).forEach((k) => { if (f[k]) sp.set(k, f[k]); });
  const qs = sp.toString();
  return useAdminGet<AdminTransactionRow[]>(["transactions", qs], `/admin/transactions${qs ? `?${qs}` : ""}`);
};

export const useNetwork = () => useAdminGet<NetworkOverview>(["network"], "/admin/network", true, 30_000);

export const useAdminSessions = (scope: SessionScope, soonMinutes = 15) =>
  useAdminGet<AdminSessionsResponse>(["sessions", scope, soonMinutes], `/admin/sessions?scope=${scope}&soon=${soonMinutes}`, true, 30_000);

export const useAdminRewards = () => useAdminGet<RewardsOverview>(["rewards"], "/admin/rewards");
export const useSaveRewardSettings = () =>
  useAdminMutation((b: RewardAdminSettings) => api<RewardAdminSettings>("/admin/rewards/settings", { method: "PUT", body: b }));
export const useAwardBonus = () =>
  useAdminMutation((b: AwardBonusRequest) => api<{ newBalance: number }>("/admin/rewards/bonus", { method: "POST", body: b }));
export const useSavePromotion = () =>
  useAdminMutation(({ id, input }: { id?: string | undefined; input: PromotionInput }) =>
    id ? api<Promotion>(`/admin/rewards/promotions/${id}`, { method: "PUT", body: input }) : api<Promotion>("/admin/rewards/promotions", { method: "POST", body: input }));

export const useAdminSettings = () => useAdminGet<AdminSettings>(["settings"], "/admin/settings");
export const useSaveSettings = () =>
  useAdminMutation((b: AdminSettingsInput) => api<AdminSettings>("/admin/settings", { method: "PUT", body: b }));

export const useAudit = () => useAdminGet<AuditEntry[]>(["audit"], "/admin/audit");
