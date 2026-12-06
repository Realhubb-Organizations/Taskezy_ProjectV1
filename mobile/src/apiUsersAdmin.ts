// Settings › Manage Users extras — same endpoints as the website
// (frontend/src/lib/apiClient.ts).
import { request, ApiFullUser } from "./api";

// Admin only — a user's registered devices. source: "app" = phone app,
// "web" = a browser they marked "trust this device" at login.
export interface ApiUserDevice {
  device_name: string | null;
  platform: string;
  created_at: string;
  last_seen_at: string;
  source: "app" | "web";
  live_status: "active" | "idle" | "offline";
}
export function apiListUserDevices(userId: string): Promise<ApiUserDevice[]> {
  return request<ApiUserDevice[]>(`/api/v1/users/${userId}/devices`);
}

// Super Admin only — the server refuses these two flags from anyone else.
export function apiSetUserAccess(userId: string, input: { canBulkUploadCrmLeads?: boolean; canBulkChangeLeadProperty?: boolean }): Promise<ApiFullUser> {
  return request<ApiFullUser>(`/api/v1/users/${userId}`, { method: "PATCH", body: JSON.stringify(input) });
}

// Make a user inactive (one-way), as the website's useMakeUserInactive does.
export function apiDeactivateUser(userId: string): Promise<{ deactivated: boolean }> {
  return request<{ deactivated: boolean }>(`/api/v1/users/${userId}/deactivate`, { method: "POST", body: JSON.stringify({}) });
}

// Stuck Calls › Solve — frees the agent; the feedback stays pending on the lead.
export function apiForceCompleteCallAttempt(id: string): Promise<unknown> {
  return request<unknown>(`/api/v1/call-attempts/${id}/force-complete`, { method: "POST" });
}
