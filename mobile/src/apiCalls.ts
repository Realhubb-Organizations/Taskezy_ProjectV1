// Call / WhatsApp feedback endpoints — the same calls the website makes
// (frontend/src/lib/apiClient.ts, "Call/WhatsApp attempts" section and the
// lead status / call-status / note updates the feedback form saves).
import { request, ApiLeadRow } from "./api";

export interface ApiCallAttemptRow {
  id: string;
  lead_id: string;
  caller_user_id: string;
  channel: "CALL" | "WHATSAPP";
  started_at: string | null;
  ended_at: string;
  duration_seconds: number | null;
  status: "PENDING_FEEDBACK" | "COMPLETED";
  outcome: string | null;
  notes: string | null;
  created_at: string;
}

/** Logged when the agent comes back to the app after the dialer / WhatsApp opened. */
export function apiCreateCallAttempt(input: { leadId: string; channel: "CALL" | "WHATSAPP"; startedAt?: string; durationSeconds?: number }): Promise<ApiCallAttemptRow> {
  return request<ApiCallAttemptRow>("/api/v1/call-attempts", { method: "POST", body: JSON.stringify(input) });
}

/** This user's open feedback form, if any (re-shown after the app was closed). */
export function apiGetPendingCallAttempt(): Promise<ApiCallAttemptRow | null> {
  return request<ApiCallAttemptRow | null>("/api/v1/call-attempts/pending");
}

export interface HeldCallFeedback {
  id: string;
  lead_id: string;
  lead_name: string | null;
  channel: "CALL" | "WHATSAPP";
  created_at: string;
}

/** Feedback held on leads — the "Call feedback pending" list. */
export function apiListHeldCallFeedback(): Promise<HeldCallFeedback[]> {
  return request<HeldCallFeedback[]>("/api/v1/call-attempts/held");
}

/** Reopen feedback held on a lead so the agent can fill it. */
export function apiResumeCallAttempt(id: string): Promise<ApiCallAttemptRow> {
  return request<ApiCallAttemptRow>(`/api/v1/call-attempts/${id}/resume`, { method: "POST" });
}

/** The feedback form couldn't load its lead: tell the server why (logged only). Never throws. */
export function apiReportCallLeadLoadError(
  attemptId: string,
  details: { stage: string; attempt?: number; status?: number; message?: string; usedSavedCopy?: boolean }
): void {
  request(`/api/v1/call-attempts/${attemptId}/client-error`, { method: "POST", body: JSON.stringify(details) }).catch(() => { /* best effort */ });
}

export function apiSubmitCallFeedback(id: string, input: { outcome: string; notes: string; scheduledAt?: string; rescheduleReason?: string }): Promise<ApiCallAttemptRow> {
  return request<ApiCallAttemptRow>(`/api/v1/call-attempts/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}

/** Status change from the feedback form. After a WhatsApp message the lead keeps its scheduled call. */
export function apiUpdateLeadStatusFromFeedback(leadId: string, statusCode: string, keepSchedule: boolean, expectedStatus?: string): Promise<ApiLeadRow> {
  return request<ApiLeadRow>(`/api/v1/leads/${leadId}/status`, {
    method: "PATCH",
    body: JSON.stringify({ statusCode, expectedStatus, ...(keepSchedule ? { keepSchedule: true } : {}) })
  });
}

export type CallStatus = "Connected" | "Call Back" | "RNR" | "Not Reachable";

/** Data Calling leads: their own Call Status (+ sub-status) and note. */
/** `seen`: the call result shown before this change (website apiUpdateCallStatus). */
export function apiUpdateCallStatus(leadId: string, callStatus: CallStatus, callSubStatus: string | null | undefined, note: string, seen?: SeenCallResult): Promise<ApiLeadRow> {
  return request<ApiLeadRow>(`/api/v1/leads/${leadId}/call-status`, {
    method: "PATCH",
    body: JSON.stringify({ ...(callSubStatus !== undefined ? { callStatus, callSubStatus, note } : { callStatus, note }), ...seenCallBody(seen) })
  });
}

export interface SeenCallResult { callStatus: string | null; callSubStatus: string | null }
export const seenCallBody = (seen?: SeenCallResult) =>
  seen ? { expectedCallStatus: seen.callStatus, expectedCallSubStatus: seen.callSubStatus } : {};
