import type { Dashboard, Entry } from "../types";
import { invoke } from "@tauri-apps/api/core";
const base = import.meta.env.VITE_API_BASE_URL ?? "http://127.0.0.1:4318";
const user = "00000000-0000-4000-8000-000000000001";
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  if ("__TAURI_INTERNALS__" in window) {
    return invoke<T>("api_request", {
      method: init?.method ?? "GET",
      path,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
    });
  }
  const r = await fetch(base + path, {
    ...init,
    headers: {
      "content-type": "application/json",
      "x-time-tracker-user": user,
      ...init?.headers,
    },
  });
  if (!r.ok) {
    const b = await r.json().catch(() => ({}));
    throw new Error(b.error ?? `请求失败 (${r.status})`);
  }
  return r.json();
}
export const api = {
  connectionInfo: () => invoke<{ configured: boolean; apiBase?: string }>("connection_info"),
  configureConnection: (apiBase: string, token: string) =>
    invoke<{ configured: boolean; apiBase?: string }>("configure_connection", { apiBase, token }),
  clearConnection: () => invoke<void>("clear_connection"),
  profile: () => request<{ id: string; displayName: string; timezone: string; locale: "zh-CN" | "en-US" }>("/api/profile"),
  updateProfile: (body: { timezone: string; locale: "zh-CN" | "en-US" }) =>
    request("/api/profile", { method: "PATCH", body: JSON.stringify(body) }),
  dashboard: () => request<Dashboard>("/api/dashboard"),
  entries: (query = "") => request<{ entries: Entry[] }>(`/api/entries${query}`),
  reports: (query: string) => request<import("../types").ReportData>(`/api/reports?${query}`),
  createProject: (body: {
    name: string;
    description?: string;
    color: string;
  }) =>
    request("/api/projects", { method: "POST", body: JSON.stringify(body) }),
  createTask: (body: {
    projectId: string;
    name: string;
    description?: string;
    start: boolean;
  }) => request("/api/tasks", { method: "POST", body: JSON.stringify(body) }),
  start: (id: string) => request(`/api/tasks/${id}/start`, { method: "POST" }),
  stop: () => request("/api/timer/stop", { method: "POST" }),
  updateProject: (id: string, body: Record<string, unknown>) =>
    request(`/api/projects/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  updateTask: (id: string, body: Record<string, unknown>) =>
    request(`/api/tasks/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  createEntry: (body: Record<string, unknown>) =>
    request("/api/entries", { method: "POST", body: JSON.stringify(body) }),
  updateEntry: (id: string, body: Record<string, unknown>) =>
    request(`/api/entries/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  deleteEntry: (id: string) =>
    request(`/api/entries/${id}`, { method: "DELETE" }),
};
