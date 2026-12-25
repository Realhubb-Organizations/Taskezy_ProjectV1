// Thin client for Taskezy-Server — same endpoints, same auth flow as the web
// app's frontend/src/lib/apiClient.ts (Bearer access token + httpOnly refresh
// cookie, one refresh-and-retry on 401). Nothing here needs a server change:
// a native app sends no Origin header, which the server's CORS check already
// allows, and Android's native cookie store keeps the refresh cookie.
import * as SecureStore from "expo-secure-store";

export const API_BASE_URL = process.env.EXPO_PUBLIC_API_URL || "https://api.taskezy.in";
const ACCESS_TOKEN_KEY = "taskezy_access_token";
const REQUEST_TIMEOUT_MS = 25_000;

let accessToken: string | null = null;

export async function loadAccessToken(): Promise<string | null> {
  if (!accessToken) accessToken = await SecureStore.getItemAsync(ACCESS_TOKEN_KEY);
  return accessToken;
}

async function setAccessToken(token: string | null): Promise<void> {
  accessToken = token;
  if (token) await SecureStore.setItemAsync(ACCESS_TOKEN_KEY, token);
  else await SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY);
}

// ---------- "Signed out" flag + session counter ----------
// Signing out with no internet can't reach the server, so the refresh cookie
// stays on the phone. This saved flag stops the app from using that cookie to
// sign the old person back in on the next start. Cleared only by a new sign-in
// (password, email code or Google). The trusted-device cookie is not touched.
const SIGNED_OUT_KEY = "taskezy_signed_out";
let signedOut: boolean | null = null; // null = not read from the phone yet

async function isSignedOut(): Promise<boolean> {
  if (signedOut === null) {
    try { signedOut = (await SecureStore.getItemAsync(SIGNED_OUT_KEY)) === "1"; } catch { signedOut = false; }
  }
  return signedOut;
}

// Bumped on every sign-out. A token refresh that was already on its way when
// the person signed out sees the change and throws its result away.
let sessionGeneration = 0;

/** Sign-out on this phone: forget the token and remember "signed out". */
async function markSignedOut(): Promise<void> {
  sessionGeneration++;
  signedOut = true;
  try { await SecureStore.setItemAsync(SIGNED_OUT_KEY, "1"); } catch { /* memory flag still holds for this run */ }
  await setAccessToken(null);
}

/** A real sign-in: drop the "signed out" flag, then save the new token. */
async function saveSignInToken(token: string): Promise<void> {
  signedOut = false;
  try { await SecureStore.deleteItemAsync(SIGNED_OUT_KEY); } catch { /* memory flag is enough for this run */ }
  await setAccessToken(token);
}

export class ApiRequestError extends Error {
  /** The server's error.details as sent (e.g. { attemptId } with FEEDBACK_PENDING). */
  constructor(public status: number, message: string, public code?: string, public details?: Record<string, unknown>) {
    super(message);
    this.name = "ApiRequestError";
  }
}

/**
 * Someone else changed this lead after it was shown here, so the save was
 * not applied (server leadConflict.ts). The message says what changed and who.
 */
export const isLeadChangedError = (err: unknown): err is ApiRequestError => err instanceof ApiRequestError && err.code === "LEAD_CHANGED";

/** Server refused an action because the agent owes call feedback on that lead (website apiClient.ts). */
export const FEEDBACK_PENDING_CODE = "FEEDBACK_PENDING";
// Website fires a window event here; the app's feedback form (CallFeedbackSheet)
// registers this handler instead, so it can reopen that form.
let feedbackPendingHandler: ((attemptId: string) => void) | null = null;
export function setFeedbackPendingHandler(handler: ((attemptId: string) => void) | null): void {
  feedbackPendingHandler = handler;
}

// timeoutMs: a longer wait for the few slow calls (website does the same, e.g. Meta Page checks).
export type RequestOptions = RequestInit & { timeoutMs?: number };

async function fetchWithTimeout(url: string, options: RequestOptions): Promise<Response> {
  const { timeoutMs, ...init } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs ?? REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, credentials: "include", signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new ApiRequestError(408, "Could not reach the server — check your connection and try again.");
    }
    throw new ApiRequestError(0, "Could not reach the server — check your connection and try again.");
  } finally {
    clearTimeout(timer);
  }
}

export interface Envelope<T> {
  success: boolean;
  data: T;
  meta?: { page: number; pageSize: number; totalCount: number; totalPages: number };
  error?: { code: string; message: string; details?: { formErrors?: string[]; fieldErrors?: Record<string, string[] | undefined>; attemptId?: string } & Record<string, unknown> };
}

function errorMessageOf(error: Envelope<unknown>["error"] | undefined): string {
  const details = error?.details;
  const fieldMessage = details?.fieldErrors && Object.values(details.fieldErrors).find(m => m && m.length)?.[0];
  return fieldMessage || details?.formErrors?.[0] || error?.message || "Request failed";
}

// Shared in-flight refresh so several 401s at once make one /refresh call.
let refreshPromise: Promise<boolean> | null = null;

// Called once when the session really ended (refresh refused after a 401) —
// App logs out to the Login screen with a short message.
let sessionExpiredHandler: (() => void) | null = null;
export function setSessionExpiredHandler(handler: (() => void) | null): void {
  sessionExpiredHandler = handler;
}

/**
 * true = new access token saved. false = the server refused the refresh
 * (401/403: signed out, expired or deactivated) and the token is cleared.
 * No signal / timeout / server down: throws and KEEPS the saved token, so a
 * weak connection never signs the person out.
 */
export async function refreshAccessToken(): Promise<boolean> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    // Signed out on this phone: never use the leftover refresh cookie.
    if (await isSignedOut()) return false;
    const generation = sessionGeneration;
    const res = await fetchWithTimeout(`${API_BASE_URL}/api/v1/auth/refresh`, { method: "POST" });
    // Signed out while this was on its way: don't save a token for the old session.
    if (generation !== sessionGeneration) return false;
    if (res.status === 401 || res.status === 403) {
      await setAccessToken(null);
      return false;
    }
    const json = res.ok ? await res.json().catch(() => null) : null;
    const token = json?.data?.accessToken;
    if (generation !== sessionGeneration) return false;
    if (typeof token !== "string" || !token) {
      throw new ApiRequestError(res.ok ? 0 : res.status, "Could not reach the server — check your connection and try again.");
    }
    await setAccessToken(token);
    return true;
  })();
  try {
    return await refreshPromise;
  } finally {
    refreshPromise = null;
  }
}

// ---------- Speed: share identical GETs that are already on the way ----------
// Two screens asking for the same URL with the same sign-in at the same moment
// get one network call. Each caller parses its own copy of the body, so no
// screen can change another's data. Only GETs; a write (or a live "data
// changed") forgets the shared ones, so a read after a change is always new.
interface RawResponse { status: number; ok: boolean; text: string }
const inflightGets = new Map<string, Promise<RawResponse>>();

/** New GETs start fresh from here on (after a change on the server). */
export function forgetInflightGets(): void {
  inflightGets.clear();
}

// Called after any write (POST / PATCH / PUT / DELETE) — e.g. the shared
// "all leads" download is dropped so the next read is fresh.
const mutationListeners = new Set<() => void>();
export function onApiMutation(listener: () => void): () => void {
  mutationListeners.add(listener);
  return () => { mutationListeners.delete(listener); };
}
// Writes that change no lead data (heartbeats, live-stream ticket, read-only searches, download log).
const NON_DATA_WRITES = ["/api/v1/leads/export", "/api/v1/presence/", "/api/v1/notifications/stream-ticket", "/api/v1/leads/search-by-phones", "/api/v1/reports/exports", "/client-error", "/api/v1/auth/refresh"];

async function sendRaw(path: string, options: RequestOptions, token: string | null): Promise<RawResponse> {
  const res = await fetchWithTimeout(`${API_BASE_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {})
    }
  });
  const text = await res.text().catch(() => "");
  return { status: res.status, ok: res.ok, text };
}

function send(path: string, options: RequestOptions, token: string | null): Promise<RawResponse> {
  const method = (options.method || "GET").toUpperCase();
  if (method !== "GET" || options.body != null) {
    const done = () => {
      if (NON_DATA_WRITES.some(p => path.includes(p))) return;
      inflightGets.clear();
      mutationListeners.forEach(l => { try { l(); } catch { /* never break the request */ } });
    };
    return sendRaw(path, options, token).finally(done);
  }
  const key = `${token ?? ""}\n${path}\n${options.timeoutMs ?? ""}\n${options.headers ? JSON.stringify(options.headers) : ""}`;
  const shared = inflightGets.get(key);
  if (shared) return shared;
  const p = sendRaw(path, options, token).finally(() => { if (inflightGets.get(key) === p) inflightGets.delete(key); });
  inflightGets.set(key, p);
  return p;
}

export async function requestEnvelope<T>(path: string, options: RequestOptions = {}, allowRefreshRetry = true): Promise<Envelope<T>> {
  const token = await loadAccessToken();
  const res = await send(path, options, token);

  // Same rule as the web client: /login and /refresh never retry.
  const skipRefreshRetry = path.startsWith("/api/v1/auth/login") || path.startsWith("/api/v1/auth/refresh");
  if (res.status === 401 && allowRefreshRetry && !skipRefreshRetry) {
    const refreshed = await refreshAccessToken();
    if (refreshed) return requestEnvelope<T>(path, options, false);
    // Refresh refused: the session is over. Only when this request was sent
    // signed in — the token is cleared now, so later 401s never repeat this.
    if (token && sessionExpiredHandler) {
      try { sessionExpiredHandler(); } catch { /* never hide the real error */ }
    }
  }

  let json: Envelope<T> | null = null;
  try { json = res.text ? (JSON.parse(res.text) as Envelope<T>) : null; } catch { json = null; }
  if (!res.ok || !json?.success) {
    // The agent still owes call feedback on this lead: reopen that form (the
    // caller still gets the error), same as the website.
    const attemptId = json?.error?.details?.attemptId;
    if (json?.error?.code === FEEDBACK_PENDING_CODE && typeof attemptId === "string" && attemptId && feedbackPendingHandler) {
      try { feedbackPendingHandler(attemptId); } catch { /* never hide the real error */ }
    }
    throw new ApiRequestError(res.status, errorMessageOf(json?.error), json?.error?.code, json?.error?.details);
  }
  return json;
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  return (await requestEnvelope<T>(path, options)).data;
}

/**
 * Every page of a paged list, in page order: page 1 first (it says how many
 * pages there are), then the rest a few at a time instead of one by one.
 * Same pages, same page size, same rows and order as a one-by-one loop.
 * `maxPages` keeps a loop's existing page cap.
 */
export async function collectPages<T>(
  fetchPage: (page: number) => Promise<{ rows: T[]; totalPages: number | null }>,
  opts: { concurrency?: number; maxPages?: number } = {}
): Promise<T[]> {
  const first = await fetchPage(1);
  const last = Math.min(first.totalPages ?? 1, opts.maxPages ?? Infinity);
  if (last <= 1) return first.rows;
  const pages: T[][] = new Array(last);
  pages[0] = first.rows;
  let next = 2;
  const worker = async () => {
    while (next <= last) {
      const page = next++;
      pages[page - 1] = (await fetchPage(page)).rows;
    }
  };
  await Promise.all(Array.from({ length: Math.min(opts.concurrency ?? 4, last - 1) }, worker));
  return ([] as T[]).concat(...pages);
}

// ---------- Auth ----------

export interface ApiUser {
  id: string;
  first_name: string;
  last_name: string | null;
  email: string;
  role: "ADMIN" | "FINANCE" | "AGENT";
  department: string | null;
  role_type: string | null;
  designation: string | null;
  status: string;
  must_reset_password: boolean;
  /** May see campaign information (server config/campaignAccess.ts). */
  can_view_campaigns?: boolean;
}

export type ApiLoginResult =
  | { otpRequired: false; user: ApiUser }
  | { otpRequired: true; challengeId: string; maskedEmail: string };

export async function apiLogin(email: string, password: string): Promise<ApiLoginResult> {
  const data = await request<
    { otpRequired: true; challengeId: string; email: string } | { otpRequired?: false; accessToken: string; user: ApiUser }
  >("/api/v1/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
  if (data.otpRequired) return { otpRequired: true, challengeId: data.challengeId, maskedEmail: data.email };
  await saveSignInToken(data.accessToken);
  return { otpRequired: false, user: data.user };
}

export async function apiVerifyLoginOtp(challengeId: string, code: string, trustDevice: boolean): Promise<ApiUser> {
  const data = await request<{ accessToken: string; user: ApiUser }>("/api/v1/auth/login/verify-otp", {
    method: "POST",
    body: JSON.stringify({ challengeId, code, trustDevice })
  });
  await saveSignInToken(data.accessToken);
  return data.user;
}

export async function apiResendLoginOtp(challengeId: string): Promise<void> {
  await request("/api/v1/auth/login/resend-otp", { method: "POST", body: JSON.stringify({ challengeId }) });
}

// "Sign in with Google": sends the ID token Google gave the phone; the server
// verifies it and answers exactly like a password login (no email code).
export async function apiGoogleLogin(credential: string): Promise<ApiUser> {
  const data = await request<{ accessToken: string; user: ApiUser }>("/api/v1/auth/google", {
    method: "POST",
    body: JSON.stringify({ credential })
  });
  await saveSignInToken(data.accessToken);
  return data.user;
}

export async function apiLogout(): Promise<void> {
  try {
    // Short wait: with no signal, logout finishes on the phone quickly anyway.
    await request("/api/v1/auth/logout", { method: "POST", timeoutMs: 6_000 });
  } finally {
    // Even when the server couldn't be reached (the refresh cookie is still
    // on the phone), this phone stays signed out until the next sign-in.
    await markSignedOut();
  }
}

export function apiGetMe(): Promise<ApiUser> {
  return request<ApiUser>("/api/v1/auth/me");
}

/** Signed out locally (session ended / must sign in again): same "signed out" rules as logout. */
export async function clearSession(): Promise<void> {
  await markSignedOut();
}

// ---------- Leads ----------

export interface LeadListFilters {
  status?: string[];
  assignedAgentId?: string[];
  campaign?: string[];
  propertyId?: string[];
  /** Also include leads with no property (the Property filter's "Not set"). */
  noProperty?: boolean;
  dateFrom?: string;
  dateTo?: string;
  search?: string;
  sortDir?: "asc" | "desc";
  /** Leave out Data Calling ("Bulk Upload") leads — the website's Leads page and Analytics send it. */
  excludeBulkUpload?: boolean;
  /** Source column filter: the lead's own source group (Meta / Google / Data). */
  sourceBucket?: ("META" | "GOOGLE" | "DATA")[];
  /** Only these leads (a notification's alert list) — website LeadListFilters.leadIds. */
  leadIds?: string[];
  // ---- Data Calling page (website lib/dataCallingFilters.ts) ----
  /** Only Data Calling leads (sub-source set, not removed from Data Calling). */
  dataCallingOnly?: boolean;
  /** Only leads with a salesperson. */
  assignedOnly?: boolean;
  subSource?: string[];
  /** Called with the Call button (any day, or calledFrom..calledTo). */
  calledAny?: boolean;
  calledFrom?: string;
  calledTo?: string;
  /** The day the call result was given (else the upload day). */
  resultFrom?: string;
  resultTo?: string;
  /** Called, but not Connected + Qualified. */
  callNotQualified?: boolean;
  /** Call Result ("RNR", "—"), Qualification ("Qualified", "—"), "Connected · Qualified". */
  dcCallResult?: string[];
  dcQualification?: string[];
  dcResultLabel?: string[];
  /** Property name ("Not set" = none). */
  dcProperty?: string[];
  /** Salesperson name. */
  agentName?: string[];
  /** What `search` looks in: the name only, or name + phone + salesperson. */
  searchIn?: "name" | "nameAgent";
}

/** Website lib/qualifiedLeads.ts markers: put one in `status`; sent as the server's own flag. */
export const QUALIFIED_STATUS_FILTER = "@QUALIFIED";
export const UNQUALIFIED_STATUS_FILTER = "@UNQUALIFIED";

// Same query names as the website's buildLeadFilterParams (leads.schema.ts).
export function buildLeadFilterParams(filters: LeadListFilters): string[] {
  const parts: string[] = [];
  const add = (k: string, v: string) => parts.push(`${k}=${encodeURIComponent(v)}`);
  filters.status?.forEach(s => {
    if (s === QUALIFIED_STATUS_FILTER) add("qualifiedOnly", "true");
    else if (s === UNQUALIFIED_STATUS_FILTER) add("unqualifiedOnly", "true");
    else add("status", s);
  });
  filters.assignedAgentId?.forEach(a => add("assignedAgentId", a));
  filters.campaign?.forEach(c => add("campaign", c));
  filters.propertyId?.forEach(p => add("propertyId", p));
  if (filters.noProperty) add("noProperty", "true");
  if (filters.dateFrom) add("dateFrom", filters.dateFrom);
  if (filters.dateTo) add("dateTo", filters.dateTo);
  if (filters.search) add("search", filters.search);
  if (filters.excludeBulkUpload) add("excludeBulkUpload", "true");
  if (filters.sortDir) add("sortDir", filters.sortDir);
  filters.sourceBucket?.forEach(b => add("sourceBucket", b));
  filters.leadIds?.forEach(id => add("leadIds", id));
  if (filters.dataCallingOnly) add("dataCallingOnly", "true");
  if (filters.assignedOnly) add("assignedOnly", "true");
  filters.subSource?.forEach(s => add("subSource", s));
  if (filters.calledFrom) add("calledFrom", filters.calledFrom);
  if (filters.calledTo) add("calledTo", filters.calledTo);
  if (filters.resultFrom) add("resultFrom", filters.resultFrom);
  if (filters.resultTo) add("resultTo", filters.resultTo);
  if (filters.callNotQualified) add("callNotQualified", "true");
  filters.dcCallResult?.forEach(s => add("dcCallResult", s));
  filters.dcQualification?.forEach(s => add("dcQualification", s));
  filters.dcResultLabel?.forEach(s => add("dcResultLabel", s));
  filters.dcProperty?.forEach(s => add("dcProperty", s));
  filters.agentName?.forEach(s => add("agentName", s));
  if (filters.search && filters.searchIn) add("searchIn", filters.searchIn);
  if (filters.calledAny) add("calledAny", "true");
  return parts;
}

export interface LeadSummaryStats {
  totalLeads: number;
  newLeads: number;
  rnr: number;
  callBacks: number;
  followUps: number;
  siteVisitScheduled: number;
  siteVisitDone: number;
  lowBudget: number;
  otherRequirement: number;
}

export function apiGetLeadStats(filters: LeadListFilters = {}): Promise<LeadSummaryStats> {
  const qs = buildLeadFilterParams(filters).join("&");
  return request<LeadSummaryStats>(`/api/v1/leads/stats${qs ? `?${qs}` : ""}`);
}

export interface ApiLeadRow {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  status_code: string;
  status_label: string;
  assigned_agent_id: string | null;
  assigned_agent_name: string;
  previous_agent_name: string | null;
  notes: string | null;
  notes_updated_at: string | null;
  notes_updated_by_name: string | null;
  property_id: string | null;
  property_name: string | null;
  created_at: string;
  source: string | null;
  campaign: string | null;
  meta_page_name: string | null;
  meta_form_id: string | null;
  sub_source: string | null;
  call_status: string | null;
  // Lead details' "Data Calling History" (server LIST_SELECT; website LeadDetailDrawer).
  call_sub_status?: string | null;
  rnr_call_count?: string | null;
  uploaded_by_name?: string | null;
  revived_at?: string | null;
  data_calling_property_id?: string | null;
  data_calling_property_name?: string | null;
  /** Distinct days with a logged call — Dead Lead needs 15 for non-admins. */
  dead_lead_call_days: string;
  missed_task_count?: number;
  task_due_at?: string | null;
  /** Reached Followup / Site Visit — RNR, Dead Lead and Call Back are off. */
  reached_followup_or_site_visit?: boolean;
  logs: { message: string; timestamp: string; user: string }[];
  /** With history=latest: how many history entries the lead has (logs holds only the newest). */
  log_count?: number;
}

export interface LeadsPageResult {
  rows: ApiLeadRow[];
  totalCount: number;
  totalPages: number;
}

/**
 * Leads → Download (Managers only, same as the website): every lead matching
 * `filters` as CSV text. `reason` is required; the server logs the export and
 * emails Tech and Sanjeev before it sends the file (Taskezy-Server leadExport.ts).
 */
export async function apiExportLeads(filters: LeadListFilters, reason: string, allowRefreshRetry = true): Promise<string> {
  const token = await loadAccessToken();
  const res = await send(
    `/api/v1/leads/export?${buildLeadFilterParams(filters).join("&")}`,
    { method: "POST", body: JSON.stringify({ reason }), timeoutMs: 120_000 },
    token
  );
  if (res.status === 401 && allowRefreshRetry && (await refreshAccessToken())) return apiExportLeads(filters, reason, false);
  if (!res.ok) {
    let json: Envelope<unknown> | null = null;
    try { json = res.text ? (JSON.parse(res.text) as Envelope<unknown>) : null; } catch { json = null; }
    throw new ApiRequestError(res.status, errorMessageOf(json?.error), json?.error?.code);
  }
  return res.text;
}

export async function apiListLeadsPage(
  page: number,
  pageSize: number,
  filters: LeadListFilters = {},
  /** Only each lead's newest history entry plus log_count (website apiListLeadsPage); off = the full history, as before. */
  latestHistoryOnly = false
): Promise<LeadsPageResult> {
  const parts = buildLeadFilterParams(filters);
  parts.push(`page=${page}`, `pageSize=${pageSize}`);
  if (latestHistoryOnly) parts.push("history=latest");
  const { data, meta } = await requestEnvelope<ApiLeadRow[]>(`/api/v1/leads?${parts.join("&")}`);
  return { rows: data, totalCount: meta?.totalCount ?? data.length, totalPages: meta?.totalPages ?? 1 };
}

// Super Admin: many phone numbers at once (website apiSearchLeadsByPhones).
export interface SearchLeadsByPhonesResult {
  matched: ApiLeadRow[];
  /** Exactly what was typed / uploaded, for every number with no lead. */
  notFound: string[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export function apiSearchLeadsByPhones(phones: string[], page: number, pageSize: number): Promise<SearchLeadsByPhonesResult> {
  return request<SearchLeadsByPhonesResult>("/api/v1/leads/search-by-phones", {
    method: "POST",
    body: JSON.stringify({ phones, page, pageSize })
  });
}

// ---------- Tasks ----------

export interface ApiPendingTaskRow {
  id: string;
  leadId?: string;
  dueAt: string | null;
  forceMissed: boolean;
  name: string;
  phone: string;
  email: string;
  status: string;
  feedback: string;
  taskType: string;
  assignedTo: string;
  missedCount?: number;
  isDataCalling?: boolean;
  reachedStage?: boolean;
  callStatus?: string | null;
  callSubStatus?: string | null;
}

export function apiGetPendingTasks(): Promise<ApiPendingTaskRow[]> {
  return request<ApiPendingTaskRow[]>("/api/v1/tasks/pending");
}

// ---------- Stuck calls (Admin / Manager) ----------

export interface ApiStuckCallAttempt {
  id: string;
  lead_id: string | null;
  lead_name: string | null;
  caller_user_id: string;
  caller_name: string;
  channel: "CALL" | "WHATSAPP";
  created_at: string;
}

export function apiListStuckCallAttempts(): Promise<ApiStuckCallAttempt[]> {
  return request<ApiStuckCallAttempt[]>("/api/v1/call-attempts/stuck");
}

// ---------- Notifications (same calls as the website's NotificationBell) ----------

export interface NotificationCounts {
  unreadBySystem: { CRM: number; HRMS: number; FINANCE: number };
  groups: { newLeads: number; reminders: number; activity: number; hrms: number; finance: number };
}

export function apiGetNotificationCounts(): Promise<NotificationCounts> {
  return request<NotificationCounts>("/api/v1/notifications/counts");
}

export interface ApiNotificationRow {
  id: string;
  system: "CRM" | "HRMS" | "FINANCE" | "ADMIN";
  category: string;
  title: string;
  message: string;
  read: boolean;
  lead_id: string | null;
  link: string | null;
  created_at: string;
}

export interface NotificationListFilters {
  system?: "CRM";
  category?: string[];
  excludeCategory?: string[];
}

export async function apiListNotificationsPage(page: number, pageSize: number, filters: NotificationListFilters = {}): Promise<{ rows: ApiNotificationRow[]; totalCount: number }> {
  const parts: string[] = [];
  if (filters.system) parts.push(`system=${filters.system}`);
  filters.category?.forEach(c => parts.push(`category=${encodeURIComponent(c)}`));
  filters.excludeCategory?.forEach(c => parts.push(`excludeCategory=${encodeURIComponent(c)}`));
  parts.push(`page=${page}`, `pageSize=${pageSize}`);
  const { data, meta } = await requestEnvelope<ApiNotificationRow[]>(`/api/v1/notifications?${parts.join("&")}`);
  return { rows: data, totalCount: meta?.totalCount ?? data.length };
}

// Opening a notification marks it read — same as tapping it on the website.
export function apiMarkNotificationRead(notificationId: string): Promise<{ read: boolean }> {
  return request<{ read: boolean }>(`/api/v1/notifications/${notificationId}/read`, { method: "PATCH" });
}

// ---------- Lead details & changes (same endpoints as the website) ----------

export function apiGetLead(leadId: string): Promise<ApiLeadRow> {
  return request<ApiLeadRow>(`/api/v1/leads/${leadId}`);
}

// The optional "expected…" values are what the person saw; left out, the
// server saves without checking (website apiClient.ts, same names).
export function apiUpdateLeadStatus(leadId: string, statusCode: string, expectedStatus?: string): Promise<ApiLeadRow> {
  return request<ApiLeadRow>(`/api/v1/leads/${leadId}/status`, { method: "PATCH", body: JSON.stringify({ statusCode, expectedStatus }) });
}

export function apiUpdateLeadNote(leadId: string, note: string, expectedNote?: string | null): Promise<ApiLeadRow> {
  return request<ApiLeadRow>(`/api/v1/leads/${leadId}/notes`, { method: "PATCH", body: JSON.stringify({ note, expectedNote }) });
}

export function apiGetDistinctCampaigns(filters: LeadListFilters = {}): Promise<string[]> {
  const qs = buildLeadFilterParams(filters).join("&");
  return request<string[]>(`/api/v1/leads/campaigns${qs ? `?${qs}` : ""}`);
}

export interface ApiUserDirectoryEntry {
  id: string;
  first_name: string;
  last_name: string | null;
  email: string;
  role: string;
  department: string | null;
  role_type: string | null;
  designation: string | null;
  manager_id: string | null;
  manager_name: string | null;
  status?: string;
}

export function apiListUsers(): Promise<ApiUserDirectoryEntry[]> {
  return request<ApiUserDirectoryEntry[]>("/api/v1/users");
}

export interface ApiPropertyRow {
  id: string;
  name: string;
  developer: string;
  location: string;
  price_value: string | null;
  price_type: "ABSOLUTE" | "STARTING_FROM" | null;
  property_type: string;
  property_status: string | null;
  description: string | null;
  possession_date: string | null;
  team_assignment_mode: "ALL_MEMBERS" | "CUSTOM_MEMBERS";
  kind: "LEADS" | "DATA_CALLING";
  created_at: string;
  team_members: { userId: string; name: string; percentage: number | null }[];
}

export async function apiListAllProperties(kind: "LEADS" | "DATA_CALLING" = "LEADS"): Promise<ApiPropertyRow[]> {
  return collectPages(async page => {
    const { data, meta } = await requestEnvelope<ApiPropertyRow[]>(`/api/v1/properties?page=${page}&pageSize=500&kind=${kind}`);
    return { rows: data, totalPages: meta ? meta.totalPages : null };
  });
}

export interface CreateCalendarEventInput {
  system: "CRM";
  eventType: "SITE_VISIT" | "FOLLOWUP" | "BOOKING" | "EOI";
  title: string;
  date: string;
  time?: string;
  description?: string;
  leadId?: string;
}

export function apiCreateCalendarEvent(input: CreateCalendarEventInput): Promise<unknown> {
  return request("/api/v1/calendar-events", { method: "POST", body: JSON.stringify(input) });
}

export interface CreateLeadInput {
  name: string;
  phone: string;
  email?: string;
  source?: string;
  campaign?: string;
  propertyId?: string;
  assignedAgentId: string;
  /** Admin only — starting status code; omitted = New Lead. */
  statusCode?: string;
}

export function apiCreateLead(input: CreateLeadInput): Promise<ApiLeadRow> {
  return request<ApiLeadRow>("/api/v1/leads", { method: "POST", body: JSON.stringify(input) });
}

// ---------- Leads Analytics (website LeadDashboard "Leads Analytics" tab) ----------

export interface AnalyticsFilters {
  propertyId?: string[];
  campaign?: string[];
  assignedAgentId?: string[];
  dateFrom?: string;
  dateTo?: string;
  excludeBulkUpload?: boolean;
}
export interface AgentAnalyticsStats { assignedAgentId: string; total: number; qualified: number; unqualified: number; siteVisits: number }
export interface PropertyAnalyticsStats { propertyId: string | null; total: number; qualified: number; unqualified: number; siteVisits: number }

function analyticsQuery(f: AnalyticsFilters): string {
  const parts: string[] = [];
  f.propertyId?.forEach(p => parts.push(`propertyId=${encodeURIComponent(p)}`));
  f.campaign?.forEach(c => parts.push(`campaign=${encodeURIComponent(c)}`));
  f.assignedAgentId?.forEach(a => parts.push(`assignedAgentId=${encodeURIComponent(a)}`));
  if (f.dateFrom) parts.push(`dateFrom=${f.dateFrom}`);
  if (f.dateTo) parts.push(`dateTo=${f.dateTo}`);
  if (f.excludeBulkUpload) parts.push("excludeBulkUpload=true");
  return parts.length ? `?${parts.join("&")}` : "";
}

// The website sends agent stats without the member filter (it filters names itself).
export function apiGetLeadAnalyticsStats(f: AnalyticsFilters): Promise<AgentAnalyticsStats[]> {
  return request<AgentAnalyticsStats[]>(`/api/v1/leads/analytics-stats${analyticsQuery({ ...f, assignedAgentId: undefined })}`);
}
export function apiGetLeadAnalyticsPropertyStats(f: AnalyticsFilters): Promise<PropertyAnalyticsStats[]> {
  return request<PropertyAnalyticsStats[]>(`/api/v1/leads/analytics-stats-by-property${analyticsQuery(f)}`);
}
export function apiGetRnrCallAverages(f: AnalyticsFilters): Promise<{ callsPerLeadPerDay: number | null; callsBeforeDead: number | null }> {
  return request(`/api/v1/leads/rnr-call-averages${analyticsQuery(f)}`);
}

// ---------- Settings (website settings/page.tsx; Admin only) ----------

export type UserGroup = "crm" | "admin" | "sales-managers" | "sales-agents";
export interface ApiFullUser extends ApiUserDirectoryEntry {
  phone_number?: string | null;
  status: string;
  created_at?: string;
  can_bulk_upload_crm_leads?: boolean;
  can_bulk_change_lead_property?: boolean;
}

export async function apiListUsersPage(page: number, pageSize: number, f: { search?: string; group?: UserGroup; status?: "ACTIVE" | "INACTIVE" }): Promise<{ rows: ApiFullUser[]; totalCount: number; totalPages: number }> {
  const parts = [`page=${page}`, `pageSize=${pageSize}`];
  if (f.search) parts.push(`search=${encodeURIComponent(f.search)}`);
  if (f.group) parts.push(`group=${f.group}`);
  if (f.status) parts.push(`status=${f.status}`);
  const { data, meta } = await requestEnvelope<ApiFullUser[]>(`/api/v1/users?${parts.join("&")}`);
  return { rows: data, totalCount: meta?.totalCount ?? data.length, totalPages: meta?.totalPages ?? 1 };
}

export interface CreateUserInput {
  firstName: string;
  lastName?: string;
  email: string;
  phoneNumber?: string;
  designation?: string;
  role: "ADMIN" | "FINANCE" | "AGENT";
  roleType?: "MANAGER" | "MEMBER";
  employmentType?: "FULL_TIME";
  department?: "SALES" | "TECH" | "MARKETING" | "FINANCE";
  managerId?: string;
  password: string;
}
export function apiCreateUser(input: CreateUserInput): Promise<ApiFullUser> {
  return request<ApiFullUser>("/api/v1/users", { method: "POST", body: JSON.stringify(input) });
}

export interface EditUserInput {
  firstName?: string;
  lastName?: string;
  email?: string;
  designation?: string;
  roleType?: "MANAGER" | "MEMBER";
  status?: "ACTIVE" | "INACTIVE";
  managerId?: string | null;
}
export function apiEditUser(userId: string, input: EditUserInput): Promise<ApiFullUser> {
  return request<ApiFullUser>(`/api/v1/users/${userId}`, { method: "PATCH", body: JSON.stringify(input) });
}

export function apiResetUserPassword(userId: string, newPassword: string): Promise<{ passwordReset: boolean }> {
  return request(`/api/v1/users/${userId}/password`, { method: "PATCH", body: JSON.stringify({ newPassword }) });
}

export interface ApiPresenceRow { userId: string; name: string; role: string; status: "active" | "idle" | "offline"; lastActiveAt: number | null }
export function apiGetPresence(): Promise<ApiPresenceRow[]> {
  return request<ApiPresenceRow[]>("/api/v1/presence");
}

export function apiAnnounceToEveryone(message: string): Promise<{ sent: boolean }> {
  return request("/api/v1/notifications/announce", { method: "POST", body: JSON.stringify({ message }) });
}

export interface ApiMetaConnection { id: string; page_id: string; page_name: string; status: "ACTIVE" | "DISCONNECTED"; last_synced_at: string | null; created_at?: string }
export function apiListMetaConnections(): Promise<ApiMetaConnection[]> {
  return request<ApiMetaConnection[]>("/api/v1/meta/connections");
}
export interface ApiGoogleAdsAccount { id: string; name: string; status: "ACTIVE" | "DISCONNECTED"; created_at: string }
export function apiListGoogleAdsAccounts(): Promise<ApiGoogleAdsAccount[]> {
  return request<ApiGoogleAdsAccount[]>("/api/v1/google-ads/accounts");
}

// First-time login: the user replaces their temporary password (website changeOwnPassword).
export async function apiChangePassword(currentPassword: string, newPassword: string): Promise<{ passwordChanged: boolean }> {
  const data = await request<{ passwordChanged: boolean; accessToken?: string }>("/api/v1/auth/password", {
    method: "PATCH",
    body: JSON.stringify({ currentPassword, newPassword })
  });
  if (data.accessToken) await setAccessToken(data.accessToken);
  return { passwordChanged: data.passwordChanged };
}

// ---------- Lead details actions (website LeadDetailDrawer) ----------

export interface ApiFollowupRow { id: string; lead_id: string | null; lead_name: string; scheduled_at: string; status: string; call_type: string }

export async function apiListFollowupsPage(page: number, pageSize: number, f: { status?: string[]; leadId?: string[]; assignedToId?: string[]; dateFrom?: string; dateTo?: string }): Promise<{ rows: ApiFollowupRow[] }> {
  const parts = [`page=${page}`, `pageSize=${pageSize}`];
  f.status?.forEach(s => parts.push(`status=${s}`));
  f.leadId?.forEach(id => parts.push(`leadId=${id}`));
  f.assignedToId?.forEach(id => parts.push(`assignedToId=${id}`));
  if (f.dateFrom) parts.push(`dateFrom=${f.dateFrom}`);
  if (f.dateTo) parts.push(`dateTo=${f.dateTo}`);
  const { data } = await requestEnvelope<ApiFollowupRow[]>(`/api/v1/followups?${parts.join("&")}`);
  return { rows: data };
}

export function apiCreateFollowup(input: { scheduledAt: string; leadId?: string; leadName: string; phone?: string; callType: "CALLBACK" | "MEETING" | "SITE_VISIT"; assignedToId: string; rescheduleReason?: string; logActivity?: boolean }): Promise<ApiFollowupRow> {
  return request<ApiFollowupRow>("/api/v1/followups", { method: "POST", body: JSON.stringify(input) });
}

export function apiGetSiteVisitHistory(leadId: string): Promise<{ hadSiteVisit: boolean }> {
  return request<{ hadSiteVisit: boolean }>(`/api/v1/followups/lead/${leadId}/site-visit-history`);
}

export function apiReassignLead(leadId: string, newAgentId: string, note: string, expectedAgentId?: string | null): Promise<ApiLeadRow> {
  return request<ApiLeadRow>(`/api/v1/leads/${leadId}/reassign`, { method: "PATCH", body: JSON.stringify({ newAgentId, note, expectedAgentId }) });
}

export function apiSetLeadProperty(leadId: string, propertyId: string | null, kind: "MAIN" | "DATA_CALLING" = "MAIN", expectedPropertyId?: string | null): Promise<ApiLeadRow> {
  return request<ApiLeadRow>(`/api/v1/leads/${leadId}/property`, { method: "PATCH", body: JSON.stringify({ propertyId, kind, expectedPropertyId }) });
}
