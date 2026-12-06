import type { ApiResponse } from "@starlink/shared";

const BASE = import.meta.env.VITE_API_URL ?? "";

export class ApiError extends Error {
  constructor(public code: string, message: string, public status: number = 0) { super(message); }
}
export const isUnauthorized = (e: unknown): boolean => e instanceof ApiError && e.status === 401;

const USE_MOCK = import.meta.env.DEV && import.meta.env.VITE_USE_MOCK === "true";

export type HttpMethod = "GET" | "POST" | "PUT" | "DELETE";
export interface ApiInit { method?: HttpMethod; body?: unknown }

export async function api<T>(path: string, init?: ApiInit): Promise<T> {
  if (USE_MOCK) {
    const mod = await import("../mock/mockApi.ts");
    try { return (await mod.mockApi(path, init)) as T; }
    catch (e) {
      if (e instanceof mod.MockHttpError) throw new ApiError(e.code, e.message, e.status);
      throw new ApiError("MOCK", e instanceof Error ? e.message : "Mock error");
    }
  }
  let res: Response;
  try {
    const req: RequestInit = { method: init?.method ?? "GET", credentials: "include" };
    if (init?.body !== undefined) {
      req.headers = { "Content-Type": "application/json" };
      req.body = JSON.stringify(init.body);
    }
    res = await fetch(`${BASE}/api${path}`, req);
  } catch {
    throw new ApiError("NETWORK", "Can't reach the server. Check your connection and try again.");
  }
  const json = (await res.json().catch(() => null)) as ApiResponse<T> | null;
  if (!json) throw new ApiError("BAD_RESPONSE", "Unexpected server response.", res.status);
  if (!json.ok) throw new ApiError(json.error.code, json.error.message, res.status);
  return json.data;
}
