import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AccountSummary, Branding, ReceiptsResponse, CustomerProfile, NotificationItem, OtpRequest, OtpRequestResponse,
  OtpVerifyRequest, PointsHistoryItem, ReconnectRequest, ReconnectResponse,
} from "@starlink/shared";
import { api, isUnauthorized } from "./client.ts";

export const DEFAULT_BRANDING: Branding = {
  businessName: "STARLINK MTAANI", supportContact: "", supportPhone: "", tagline: "Your Wi-Fi. Your Time. Your Connection.",
};

export const useBranding = () =>
  useQuery({ queryKey: ["branding"], staleTime: 5 * 60_000, retry: 1, queryFn: () => api<Branding>("/branding") });

export const useMe = () =>
  useQuery({
    queryKey: ["me"], retry: false,
    queryFn: async (): Promise<CustomerProfile | null> => {
      try { return await api<CustomerProfile | null>("/me"); } catch (e) { if (isUnauthorized(e)) return null; throw e; }
    },
  });

export const useAccount = (enabled: boolean) =>
  useQuery({ queryKey: ["account"], enabled, retry: false, queryFn: () => api<AccountSummary>("/account") });

export const useReceipts = (enabled: boolean) =>
  useQuery({ queryKey: ["receipts"], enabled, retry: false, staleTime: 30_000, queryFn: () => api<ReceiptsResponse>("/account/receipts") });

export const usePointsHistory = (enabled: boolean) =>
  useQuery({ queryKey: ["pointsHistory"], enabled, retry: false, queryFn: () => api<PointsHistoryItem[]>("/rewards/history") });

export const useNotifications = (enabled: boolean) =>
  useQuery({ queryKey: ["notifications"], enabled, retry: false, refetchInterval: 30_000, queryFn: () => api<NotificationItem[]>("/notifications") });

export const useMarkNotificationsRead = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: () => api<Record<string, never>>("/notifications/read", { method: "POST" }), onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }) });
};

export const useRequestOtp = () =>
  useMutation({ mutationFn: (b: OtpRequest) => api<OtpRequestResponse>("/auth/otp/request", { method: "POST", body: b }) });

export const useVerifyOtp = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: OtpVerifyRequest) => api<CustomerProfile>("/auth/otp/verify", { method: "POST", body: b }),
    onSuccess: (p) => { qc.setQueryData(["me"], p); void qc.invalidateQueries({ queryKey: ["account"] }); void qc.invalidateQueries({ queryKey: ["rewards"] }); },
  });
};

export const useLogout = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<Record<string, never>>("/auth/logout", { method: "POST" }),
    onSuccess: () => { qc.clear(); qc.setQueryData(["me"], null); },
  });
};

export const useUpdateName = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => api<CustomerProfile>("/me", { method: "PUT", body: { name } }),
    onSuccess: (p) => { qc.setQueryData(["me"], p); void qc.invalidateQueries({ queryKey: ["account"] }); },
  });
};

export const useReconnect = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: ReconnectRequest) => api<ReconnectResponse>("/sessions/reconnect", { method: "POST", body: b }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["account"] }),
  });
};
