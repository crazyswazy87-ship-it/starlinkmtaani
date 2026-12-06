import { useMutation, useQuery } from "@tanstack/react-query";
import type {
  InitiatePaymentRequest, InitiatePaymentResponse, PackagesResponse,
  PurchaseStatusResponse, RewardsSummary,
} from "@starlink/shared";
import { api } from "./client.ts";

export const usePackages = () =>
  useQuery({ queryKey: ["packages"], queryFn: () => api<PackagesResponse>("/packages") });

export const useRewards = (contextId: string | null) =>
  useQuery({ queryKey: ["rewards", contextId], enabled: !!contextId, queryFn: () => api<RewardsSummary | null>(`/rewards/me?contextId=${contextId}`) });

export const useInitiatePayment = () =>
  useMutation({ mutationFn: (b: InitiatePaymentRequest) => api<InitiatePaymentResponse>("/payments/initiate", { method: "POST", body: b }) });

/** Server is the source of truth: poll until connection is terminal. */
export const usePurchaseStatus = (purchaseId: string | undefined) =>
  useQuery({
    queryKey: ["purchase", purchaseId],
    enabled: !!purchaseId,
    queryFn: () => api<PurchaseStatusResponse>(`/purchases/${purchaseId}`),
    refetchInterval: (q) => {
      const c = q.state.data?.connection;
      return c === "active" || c === "failed" || c === "expired" ? false : 2500;
    },
  });
