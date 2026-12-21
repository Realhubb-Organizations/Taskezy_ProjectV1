// Thin client for Taskezy-Server. Handles JWT storage/attachment and a
// one-shot refresh-and-retry on 401. See Taskezy-Server/README.md for the
// API's shape — every response is { success, data } or { success, data, meta }.

// Type-only import — erased at compile time, so this can't create a runtime
// circular dependency even though leadSummaryStats.ts itself imports a type
// from AppContext.tsx, which imports functions from this very file.
import type { LeadSummaryStats } from "@/lib/leadSummaryStats";
import { accessChangeBetween, saveAccessChange } from "./accessChange";
import { QUALIFIED_STATUS_FILTER, UNQUALIFIED_STATUS_FILTER } from "./qualifiedLeads";
import { waitOutRateLimit } from "./rateLimitWait";
import { cachedRead, clearReadCache } from "./readCache";
import type { DataTopic } from "./liveRefresh";
import type { LeadPageCounts, LeadPageCountsPart } from "./leadPageCounts";

// Areas whose changes make a saved lead answer old (lib/readCache.ts). The
// server sends "leads" for every lead change and every call made; lead rows
// also show agent and property names, and a team change alters what a
// Manager sees ("users", "properties").
const LEAD_AREAS: DataTopic[] = ["leads", "followups", "users", "properties"];
// Writes that change nothing a saved copy shows; every other write throws the
// copies away. The heartbeat runs every few seconds.
const KEEPS_SAVED_COPIES = ["/api/v1/presence/heartbeat", "/api/v1/auth/refresh"];

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";
const ACCESS_TOKEN_STORAGE_KEY = "taskezy_access_token";

let accessToken: string | null = null;

export function getAccessToken(): string | null {
  if (accessToken) return accessToken;
  if (typeof window !== "undefined") {
    accessToken = window.localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY);
  }
  return accessToken;
}

// Goes up at every sign-out. A list asked for before it is refused after it, so
// one person's data never lands in the next person's session on the same tab.
// Only real sign-outs count: a session renewal that fails on a bad connection doesn't.
let signOutCount = 0;
// The sign-out the server hasn't answered yet; the next sign-in waits for it.
let pendingLogout: Promise<void> | null = null;

export function getSignOutCount(): number {
  return signOutCount;
}

function stopIfSignedOutSince(startedIn: number): void {
  if (signOutCount !== startedIn) throw new ApiRequestError(401, "Signed out");
}

function setAccessToken(token: string | null): void {
  clearReadCache(); // sign-in, sign-out, renewal: never reuse another session's answers
  accessToken = token;
  if (typeof window === "undefined") return;
  if (token) window.localStorage.setItem(ACCESS_TOKEN_STORAGE_KEY, token);
  else window.localStorage.removeItem(ACCESS_TOKEN_STORAGE_KEY);
}

export class ApiRequestError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
    this.name = "ApiRequestError";
  }
}

// Every fetch in this file went through plain fetch() with no timeout at
// all — on weak mobile signal (the field-agent norm, not an edge case), a
// hung request left the UI waiting indefinitely: a disabled "Saving..."
// button with zero feedback and no way out, functionally identical to a
// frozen app. This is what turned "the agent put a status and the popup
// never closes" into a real support report. 408 (not 5xx) deliberately:
// every existing `err.status < 500` branch across this codebase already
// treats that bucket as "show err.message to the user" — exactly what
// should happen for a timeout's own message below.
const REQUEST_TIMEOUT_MS = 25_000;

async function fetchWithTimeout(url: string, options: RequestInit, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new ApiRequestError(408, "Could not reach the server — check your connection and try again.");
    }
    throw err;
  } finally {
    clearTimeout(timer);
    // A save can change what any saved copy shows; drop them so the user sees it at once.
    const method = options.method ?? "GET";
    if (method !== "GET" && !KEEPS_SAVED_COPIES.some(path => url.endsWith(path))) clearReadCache();
  }
}

interface Envelope<T> {
  success: boolean;
  data: T;
  meta?: { page: number; pageSize: number; totalCount: number; totalPages: number };
  error?: { code: string; message: string; details?: { formErrors?: string[]; fieldErrors?: Record<string, string[] | undefined> } };
}

// A validation refusal's message is just "Invalid request"; show the first
// field-specific reason instead (e.g. "Password must be at least 8 characters").
function errorMessageOf(error: Envelope<unknown>["error"] | undefined): string {
  const details = error?.details;
  const fieldMessage = details?.fieldErrors && Object.values(details.fieldErrors).find(m => m && m.length)?.[0];
  return fieldMessage || details?.formErrors?.[0] || error?.message || "Request failed";
}

// timeoutMs: only for the few calls that legitimately take longer than REQUEST_TIMEOUT_MS (e.g. Meta Page sync).
async function request<T>(
  path: string,
  options: RequestInit & { timeoutMs?: number } = {},
  allowRefreshRetry = true,
  startedIn = signOutCount
): Promise<T> {
  const token = getAccessToken();
  const { timeoutMs, ...init } = options;
  const res = await fetchWithTimeout(`${API_BASE_URL}${path}`, {
    ...init,
    credentials: "include", // sends the httpOnly refresh-token cookie
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers || {})
    }
  }, timeoutMs);

  // Only /login and /refresh itself should skip the retry (a 401 from
  // /login means a wrong password, not an expired token, and retrying
  // /refresh on its own 401 would loop) — every other /auth/* path,
  // especially /auth/me (the session-restore check on every app launch),
  // needs the same refresh-and-retry as any other endpoint. Excluding the
  // whole /api/v1/auth/ prefix used to mean a merely-expired 15-minute
  // access token made /auth/me fail outright instead of transparently
  // refreshing off the still-valid 7-day refresh cookie — which wiped the
  // session and forced a real re-login far more often than the token
  // lifetimes should ever require. See project_crm_role_based_lead_scoping
  // memory (2026-10-10).
  const skipRefreshRetry = path.startsWith("/api/v1/auth/login") || path.startsWith("/api/v1/auth/refresh");
  if (res.status === 401 && allowRefreshRetry && !skipRefreshRetry) {
    const refreshed = await refreshAccessToken();
    if (refreshed) return request<T>(path, options, false, startedIn);
  }

  const json = (await res.json().catch(() => null)) as Envelope<T> | null;
  if (!res.ok || !json?.success) {
    // The agent still owes call feedback on this lead: tell the app to
    // reopen that form (AppContext listens). The caller still gets the error.
    const attemptId = (json?.error?.details as { attemptId?: string } | undefined)?.attemptId;
    if (json?.error?.code === FEEDBACK_PENDING_CODE && attemptId && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(FEEDBACK_PENDING_EVENT, { detail: { attemptId } }));
    }
    throw new ApiRequestError(res.status, errorMessageOf(json?.error), json?.error?.code);
  }
  // Reads only: a save that went through must not be reported as failed.
  if (!init.method || init.method === "GET") stopIfSignedOutSince(startedIn);
  return json.data;
}

/** Server refused an action because the agent owes call feedback on that lead (feedbackLock.ts). */
export const FEEDBACK_PENDING_CODE = "FEEDBACK_PENDING";
/** window event fired with { attemptId } when that happens. */
export const FEEDBACK_PENDING_EVENT = "taskezy:feedback-pending";

async function requestWithMeta<T>(
  path: string,
  allowRefreshRetry = true,
  startedIn = signOutCount
): Promise<{ data: T[]; meta: Envelope<T[]>["meta"] }> {
  const token = getAccessToken();
  const res = await fetchWithTimeout(`${API_BASE_URL}${path}`, {
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }
  });

  // Unlike request() above, this had no refresh-and-retry at all — an
  // expired token meant apiListAllLeads's page loop (the only caller)
  // threw outright instead of transparently refreshing, same bug class as
  // the de-duplicated refreshAccessToken() above just for a different code
  // path.
  if (res.status === 401 && allowRefreshRetry) {
    const refreshed = await refreshAccessToken();
    if (refreshed) return requestWithMeta<T>(path, false, startedIn);
  }

  const json = (await res.json().catch(() => null)) as Envelope<T[]> | null;
  if (!res.ok || !json?.success) {
    throw new ApiRequestError(res.status, errorMessageOf(json?.error), json?.error?.code);
  }
  stopIfSignedOutSince(startedIn);
  return { data: json.data, meta: json.meta };
}

// loadAllRealData fires ~14 requests in parallel; if the access token has
// expired, every single one of them independently hits a 401 and would
// otherwise each call this to refresh — up to 14 simultaneous POSTs to
// /auth/refresh from one page load. If the refresh token rotates on use
// (single-use), only the first of those to land actually succeeds; the
// rest race against an already-invalidated token and fail with their own
// 401, and that same burst is often enough on its own to trip the auth
// rate limiter (see rateLimiter.ts). Sharing one in-flight promise across
// every concurrent caller means only one real network call ever happens no
// matter how many requests hit a 401 at once — everyone else just awaits
// the same result.
let refreshPromise: Promise<boolean> | null = null;

export async function refreshAccessToken(): Promise<boolean> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    const previousToken = getAccessToken();
    const startedIn = signOutCount;
    // Signed out meanwhile: this answer must not bring the old session back, or
    // end the next person's. (A sign-out still waiting may need it to finish.)
    const isOver = () => signOutCount !== startedIn && !pendingLogout;
    try {
      const res = await fetchWithTimeout(`${API_BASE_URL}/api/v1/auth/refresh`, { method: "POST", credentials: "include" });
      if (isOver()) return false;
      if (!res.ok) {
        setAccessToken(null);
        return false;
      }
      const json = await res.json();
      if (isOver()) return false;
      const newToken: string = json.data.accessToken;
      // An admin changed this person's access: end the session and say so.
      const change = accessChangeBetween(previousToken, newToken);
      if (change) {
        await fetchWithTimeout(`${API_BASE_URL}/api/v1/auth/logout`, {
          method: "POST",
          credentials: "include",
          headers: { Authorization: `Bearer ${newToken}` }
        }).catch(() => { /* signed out here either way */ });
        clearApiSession();
        saveAccessChange(change);
        return false;
      }
      setAccessToken(newToken);
      return true;
    } catch {
      if (!isOver()) setAccessToken(null);
      return false;
    }
  })();
  try {
    return await refreshPromise;
  } finally {
    refreshPromise = null;
  }
}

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
  /** May see campaign information in Reports (Super Admin always). */
  can_view_campaigns?: boolean;
}

// A correct password either signs in, or — on a device that isn't trusted
// yet — the server emails a 6-digit code and answers otpRequired; the code
// then goes to apiVerifyLoginOtp.
export type ApiLoginResult =
  | { otpRequired: false; user: ApiUser }
  | { otpRequired: true; challengeId: string; maskedEmail: string };

export async function apiLogin(email: string, password: string): Promise<ApiLoginResult> {
  await pendingLogout;
  const data = await request<
    { otpRequired: true; challengeId: string; email: string } | { otpRequired?: false; accessToken: string; user: ApiUser }
  >("/api/v1/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password })
  });
  if (data.otpRequired) return { otpRequired: true, challengeId: data.challengeId, maskedEmail: data.email };
  setAccessToken(data.accessToken);
  return { otpRequired: false, user: data.user };
}

export async function apiVerifyLoginOtp(challengeId: string, code: string, trustDevice: boolean): Promise<ApiUser> {
  const data = await request<{ accessToken: string; user: ApiUser }>("/api/v1/auth/login/verify-otp", {
    method: "POST",
    body: JSON.stringify({ challengeId, code, trustDevice })
  });
  setAccessToken(data.accessToken);
  return data.user;
}

export async function apiResendLoginOtp(challengeId: string): Promise<void> {
  await request("/api/v1/auth/login/resend-otp", { method: "POST", body: JSON.stringify({ challengeId }) });
}

// "Sign in with Google": sends the ID token Google gave the browser; the
// server verifies it and answers exactly like a password login.
export async function apiGoogleLogin(credential: string): Promise<ApiUser> {
  await pendingLogout;
  const data = await request<{ accessToken: string; user: ApiUser }>("/api/v1/auth/google", {
    method: "POST",
    body: JSON.stringify({ credential })
  });
  setAccessToken(data.accessToken);
  return data.user;
}

export async function apiLogout(): Promise<void> {
  signOutCount += 1; // from this moment, not only once the server has answered
  const sent = request("/api/v1/auth/logout", { method: "POST" }).finally(() => {
    setAccessToken(null);
    pendingLogout = null;
  });
  pendingLogout = sent.then(() => {}, () => {}); // never fails: signed out here either way
  await sent;
}

// HRMS (Dastak): a one-time pass that signs the current person in there (lib/hrms.ts).
export function apiGetHrmsPass(): Promise<{ pass: string }> {
  return request<{ pass: string }>("/api/v1/hrms/pass", { method: "POST" });
}

export function apiGetMe(): Promise<ApiUser> {
  return request<ApiUser>("/api/v1/auth/me");
}

export function isApiSessionActive(): boolean {
  return getAccessToken() !== null;
}

export function clearApiSession(): void {
  signOutCount += 1;
  setAccessToken(null);
}

export interface ApiLeadRow {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  status_code: string;
  status_label: string;
  lead_score: number | null;
  assigned_agent_id: string;
  assigned_agent_name: string;
  previous_agent_name: string | null;
  notes: string | null;
  notes_updated_at: string | null;
  notes_updated_by_name: string | null;
  // Which admin ran the bulk upload (migration 036) — null for every other
  // ingestion path, and for leads uploaded before this column existed.
  uploaded_by_name: string | null;
  reassigned_at: string | null;
  property_id: string | null;
  property_name: string | null;
  // Data Calling's own property tag (migration 055) — separate from property_id.
  data_calling_property_id: string | null;
  data_calling_property_name: string | null;
  assigned_at: string | null;
  first_response_at: string | null;
  created_at: string;
  source: string | null;
  campaign: string | null;
  meta_page_name: string | null;
  meta_form_id: string | null;
  meta_ad_id: string | null;
  // Free-text batch label set at bulk-upload time (e.g. "Kashmiri Data") —
  // null for every other ingestion path. See ApiBulkImportLeadsInput.
  sub_source: string | null;
  /** Groups one Data Calling upload row's per-salesperson copies (migration 074). */
  data_calling_lead_id?: string | null;
  /** Removed from the Data Calling list but kept in Leads (migration 065). */
  removed_from_data_calling_at?: string | null;
  /** When a fresh Meta/Google enquiry last revived this lead (migration 054_lead_status_revived). */
  revived_at?: string | null;
  // Data Calling's own, independent field (migrations 030, 068) — Connected /
  // Call Back / RNR / Not Reachable. null until the lead has been called
  // at least once.
  call_status: string | null;
  call_sub_status?: string | null;
  /** RNR leads: calls the current agent has made to this lead (NC count). */
  rnr_call_count?: string | number | null;
  /** When the call status was last set (migration 059) — the day Data Calling reports count the result on. */
  call_status_at?: string | null;
  // Distinct business-calendar days this lead has a real logged phone call —
  // the Dead Lead status option is disabled client-side until this reaches
  // leadStatusMapping.ts's DEAD_LEAD_MIN_CALL_DAYS (also enforced server-side).
  dead_lead_call_days: string;
  // Manager/Admin-only (migration 047) — how many times a follow-up tied to
  // this lead was flagged MISSED. Stripped server-side for agents (see
  // leads.handover.ts's leadForCaller), so missing/undefined for them.
  missed_task_count?: number;
  /** The lead's task time (Pending Tasks' date = Next Call Date) — see Taskezy-Server tasks/taskDue.ts. Null = no task. */
  task_due_at?: string | null;
  /** Reached Followup / Site Visit at some point — RNR, Dead Lead and Call Back are off. */
  reached_followup_or_site_visit?: boolean;
  logs: { message: string; timestamp: string; user: string }[];
  /** Lists only (history=latest): how many history entries the lead has; logs then holds just the newest. */
  log_count?: number;
}

// Pages through every lead and concatenates the results, as a bridge until the
// frontend's filter/search UI (which currently assumes the full dataset is in
// memory) is reworked for real server-side pagination — see Taskezy-Server/README.md
// and the 2026-07-21+ IMPLEMENTATIONS.md entry for why. The server deliberately
// caps pageSize at 500 (see leads.schema.ts) — that's a real safety limit, not
// something to raise just to fetch everything in one request, so this loops
// instead; 500 (not the old 100) keeps that loop to a reasonable handful of
// round trips at this system's current ~9k leads instead of ~90+. Now runs
// in the background after login/session-restore rather than blocking either
// (see AppContext's isDataLoading) — revisit (build real per-page
// server-side pagination) once the lead count grows enough that even a
// background "fetch everything" stops being viable.
const MAX_PAGE_SIZE = 500;

export async function apiListAllLeads(): Promise<ApiLeadRow[]> {
  const all: ApiLeadRow[] = [];
  let page = 1;
  const startedIn = signOutCount;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const { data, meta } = await waitOutRateLimit(() => {
      stopIfSignedOutSince(startedIn); // the wait can outlast the session
      return requestWithMeta<ApiLeadRow>(`/api/v1/leads?page=${page}&pageSize=${MAX_PAGE_SIZE}&history=latest`);
    });
    all.push(...data);
    if (!meta || page >= meta.totalPages) break;
    page += 1;
  }
  return all;
}

// Real server-side pagination for the admin Leads table — the thing the
// comment above this function was always meant to be replaced by once the
// "fetch everything" loop stopped being viable. Mirrors
// leads.schema.ts's listLeadsQuerySchema exactly: status/assignedAgentId/
// campaign are repeated-query-param multi-selects, dateFrom/dateTo are
// plain YYYY-MM-DD bounds the caller computes from whichever date-range
// preset is active, search is a single string (name/phone ILIKE).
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
  /** Leave out Data Calling ("Bulk Upload") leads. */
  excludeBulkUpload?: boolean;
  /** Campaigns page: leave out every Data Calling lead, qualified or not (server CAMPAIGN_LEAD_SQL). */
  campaignLeadsOnly?: boolean;
  /** Live-clock SLA check — see leads.repository.ts's buildLeadWhereClause. */
  missedOnly?: boolean;
  /** Leads flagged missed on this business day (YYYY-MM-DD) — the "Missed Leads Today" alert's list. */
  missedOn?: string;
  /** With missedOn: only those flagged at or before this instant (ISO). */
  missedUntil?: string;
  /** Only leads flagged missed at or after this instant (ISO). */
  missedFrom?: string;
  /** Only leads whose Next Call Date has passed (red OVERDUE). */
  overdueOnly?: boolean;
  /** Exactly these leads (a notification about several leads). */
  leadIds?: string[];
  /** Date column sort (by created date); left out = the default order. */
  sortDir?: "asc" | "desc";
  /** Which date sortDir sorts by — created (default) or assigned. */
  sortField?: "created" | "assigned";
  /** Marketing source groups (Marketing Reports drill-downs). */
  sourceBucket?: ("META" | "GOOGLE" | "DATA")[];
  /** Match `campaign` case-insensitively (Marketing Reports drill-downs). */
  campaignIgnoreCase?: boolean;
  /** Only Data Calling leads (any sub-source) — Team Reports' Data Calling drill-downs. */
  dataCallingOnly?: boolean;
  /** Only leads that have a salesperson. */
  assignedOnly?: boolean;
  /** Data Calling batch labels. */
  subSource?: string[];
  /** Data Calling call status (Connected / Call Back / RNR / Not Reachable). */
  callStatus?: string[];
  /** Qualified / Unqualified (Connected calls). */
  callSubStatus?: string[];
  /** Leads these agents called with the Call button, on calledFrom..calledTo (the call's day). */
  calledBy?: string[];
  calledFrom?: string;
  calledTo?: string;
  /** Data Calling result set on resultFrom..resultTo (the day the call status was set, migration 059). */
  resultFrom?: string;
  resultTo?: string;
  /** Data Calling "Not Qualified": called but not Connected + Qualified. */
  callNotQualified?: boolean;
  /** Data Calling page filters, as the page shows each lead (Call Status, Qualification Status, Call Result, Property name); "—" / "Not set" = none. */
  dcCallResult?: string[];
  dcQualification?: string[];
  dcResultLabel?: string[];
  dcProperty?: string[];
  /** Salesperson names. */
  agentName?: string[];
  /** What `search` looks in: "name" only, or "nameAgent" (name, phone, salesperson). Left out = name or phone. */
  searchIn?: "name" | "nameAgent";
  /** Leads called on calledFrom..calledTo by the people whose calls this person sees (Calls Made). */
  calledAny?: boolean;
}

function buildLeadFilterParams(filters: LeadListFilters): URLSearchParams {
  const params = new URLSearchParams();
  // Qualified / Unqualified markers (lib/qualifiedLeads.ts) become the server's own flags.
  filters.status?.forEach(s => {
    if (s === QUALIFIED_STATUS_FILTER) params.set("qualifiedOnly", "true");
    else if (s === UNQUALIFIED_STATUS_FILTER) params.set("unqualifiedOnly", "true");
    else params.append("status", s);
  });
  filters.assignedAgentId?.forEach(a => params.append("assignedAgentId", a));
  filters.campaign?.forEach(c => params.append("campaign", c));
  filters.propertyId?.forEach(p => params.append("propertyId", p));
  if (filters.noProperty) params.set("noProperty", "true");
  if (filters.dateFrom) params.set("dateFrom", filters.dateFrom);
  if (filters.dateTo) params.set("dateTo", filters.dateTo);
  if (filters.search) params.set("search", filters.search);
  if (filters.excludeBulkUpload) params.set("excludeBulkUpload", "true");
  if (filters.campaignLeadsOnly) params.set("campaignLeadsOnly", "true");
  if (filters.missedOnly) params.set("missedOnly", "true");
  if (filters.missedOn) params.set("missedOn", filters.missedOn);
  if (filters.missedUntil) params.set("missedUntil", filters.missedUntil);
  if (filters.missedFrom) params.set("missedFrom", filters.missedFrom);
  if (filters.overdueOnly) params.set("overdueOnly", "true");
  filters.leadIds?.forEach(id => params.append("leadIds", id));
  if (filters.sortDir) params.set("sortDir", filters.sortDir);
  if (filters.sortDir && filters.sortField) params.set("sortField", filters.sortField);
  filters.sourceBucket?.forEach(s => params.append("sourceBucket", s));
  if (filters.campaignIgnoreCase) params.set("campaignIgnoreCase", "true");
  if (filters.dataCallingOnly) params.set("dataCallingOnly", "true");
  if (filters.assignedOnly) params.set("assignedOnly", "true");
  filters.subSource?.forEach(s => params.append("subSource", s));
  filters.callStatus?.forEach(s => params.append("callStatus", s));
  filters.callSubStatus?.forEach(s => params.append("callSubStatus", s));
  filters.calledBy?.forEach(id => params.append("calledBy", id));
  if (filters.calledFrom) params.set("calledFrom", filters.calledFrom);
  if (filters.calledTo) params.set("calledTo", filters.calledTo);
  if (filters.resultFrom) params.set("resultFrom", filters.resultFrom);
  if (filters.resultTo) params.set("resultTo", filters.resultTo);
  if (filters.callNotQualified) params.set("callNotQualified", "true");
  filters.dcCallResult?.forEach(s => params.append("dcCallResult", s));
  filters.dcQualification?.forEach(s => params.append("dcQualification", s));
  filters.dcResultLabel?.forEach(s => params.append("dcResultLabel", s));
  filters.dcProperty?.forEach(s => params.append("dcProperty", s));
  filters.agentName?.forEach(s => params.append("agentName", s));
  if (filters.search && filters.searchIn) params.set("searchIn", filters.searchIn);
  if (filters.calledAny) params.set("calledAny", "true");
  return params;
}

/**
 * Data Calling's Delete All: the id of every lead matching `filters`, asked
 * fresh each time (never a saved copy). Over the server's limit, `ids` is
 * empty and `totalCount` says how many matched.
 */
export function apiListLeadIds(filters: LeadListFilters): Promise<{ ids: string[]; totalCount: number }> {
  return request<{ ids: string[]; totalCount: number }>(`/api/v1/leads/ids?${buildLeadFilterParams(filters).toString()}`);
}

export interface DataCallingFilterOptions {
  callResults: string[];
  qualifications: string[];
  resultLabels: string[];
  agents: string[];
  properties: string[];
  subSources: string[];
}

/** The Data Calling page's filter choices among the leads matching `filters` (unsorted). */
export function apiGetDataCallingFilterOptions(filters: LeadListFilters): Promise<DataCallingFilterOptions> {
  const path = `/api/v1/leads/data-calling/options?${buildLeadFilterParams(filters).toString()}`;
  return cachedRead(path, LEAD_AREAS, () => request<DataCallingFilterOptions>(path));
}

export interface LeadsPageResult {
  rows: ApiLeadRow[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export async function apiListLeadsPage(
  page: number,
  pageSize: number,
  filters: LeadListFilters = {},
  /** Screens only: reuse a fresh saved copy (lib/readCache.ts). Exports and checks before a change always ask the server. */
  useSavedCopy = false
): Promise<LeadsPageResult> {
  const params = buildLeadFilterParams(filters);
  params.set("page", String(page));
  params.set("pageSize", String(pageSize));
  // Only the latest history entry: the Activity History loads the rest when a lead is opened (useFullLeadHistory).
  params.set("history", "latest");
  const path = `/api/v1/leads?${params.toString()}`;
  const { data, meta } = useSavedCopy
    ? await cachedRead(path, LEAD_AREAS, () => requestWithMeta<ApiLeadRow>(path))
    : await requestWithMeta<ApiLeadRow>(path);
  return {
    rows: data,
    page: meta?.page ?? page,
    pageSize: meta?.pageSize ?? pageSize,
    totalCount: meta?.totalCount ?? data.length,
    totalPages: meta?.totalPages ?? 1
  };
}

/**
 * Leads page → Download (Managers only): every lead matching `filters` as a
 * CSV file. `reason` is required; the server logs the export and emails Tech
 * and Sanjeev before sending the file (Taskezy-Server leadExport.ts).
 */
export async function apiExportLeads(
  filters: LeadListFilters,
  reason: string,
  allowRefreshRetry = true
): Promise<{ blob: Blob; fileName: string }> {
  const token = getAccessToken();
  const res = await fetchWithTimeout(`${API_BASE_URL}/api/v1/leads/export?${buildLeadFilterParams(filters).toString()}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ reason })
  }, 120_000);
  if (res.status === 401 && allowRefreshRetry) {
    const refreshed = await refreshAccessToken();
    if (refreshed) return apiExportLeads(filters, reason, false);
  }
  if (!res.ok) {
    const json = (await res.json().catch(() => null)) as Envelope<unknown> | null;
    throw new ApiRequestError(res.status, errorMessageOf(json?.error), json?.error?.code);
  }
  const fileName = res.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "leads-export.csv";
  return { blob: await res.blob(), fileName };
}

/** Filters of GET /missed-records (Taskezy-Server missedRecords.routes.ts). */
export interface MissedRecordFilters {
  recordIds?: string[];
  leadIds?: string[];
  type?: "LEAD" | "CALL";
  /** Business day (YYYY-MM-DD) the miss happened on. */
  missedOn?: string;
  missedFrom?: string;
  missedUntil?: string;
  agentId?: string;
}

/** A frozen missed-lead record (migration 053): the lead exactly as it was when it was missed. */
export interface ApiMissedRecord {
  id: string;
  /** LEAD = no first response within 20 minutes; CALL = a scheduled call not done in time. */
  miss_type: "LEAD" | "CALL";
  missed_at: string;
  lead_id: string | null;
  lead_name: string;
  lead_phone: string | null;
  lead_email: string | null;
  status_code: string | null;
  call_status: string | null;
  call_sub_status: string | null;
  next_call_at: string | null;
  call_type: string | null;
  agent_id: string | null;
  agent_name: string | null;
  manager_name: string | null;
  property_name: string | null;
  campaign: string | null;
  source: string | null;
  sub_source: string | null;
  feedback: string | null;
  notes: string | null;
  lead_created_at: string | null;
  assigned_at: string | null;
  is_backfilled: boolean;
}

export async function apiListMissedRecords(
  filters: MissedRecordFilters,
  page: number,
  pageSize: number
): Promise<{ rows: ApiMissedRecord[]; totalCount: number }> {
  const params = new URLSearchParams();
  filters.recordIds?.forEach(id => params.append("recordIds", id));
  filters.leadIds?.forEach(id => params.append("leadIds", id));
  if (filters.type) params.set("type", filters.type);
  if (filters.missedOn) params.set("missedOn", filters.missedOn);
  if (filters.missedFrom) params.set("missedFrom", filters.missedFrom);
  if (filters.missedUntil) params.set("missedUntil", filters.missedUntil);
  if (filters.agentId) params.set("agentId", filters.agentId);
  params.set("page", String(page));
  params.set("pageSize", String(pageSize));
  const { data, meta } = await requestWithMeta<ApiMissedRecord>(`/api/v1/missed-records?${params.toString()}`);
  return { rows: data, totalCount: meta?.totalCount ?? data.length };
}

// Same filter shape as apiListLeadsPage, matching leads.schema.ts's
// leadStatsQuerySchema (identical filters, no page/pageSize — an aggregate
// has no "page"). Lets the admin Leads tab's 7 stat cards reflect the
// currently-applied filters without needing the full lead list in memory.
export function apiGetLeadStats(filters: LeadListFilters = {}): Promise<LeadSummaryStats> {
  const params = buildLeadFilterParams(filters);
  const qs = params.toString();
  const path = `/api/v1/leads/stats${qs ? `?${qs}` : ""}`;
  return cachedRead(path, LEAD_AREAS, () => request<LeadSummaryStats>(path));
}

/** Lead counts per created day, property, status (DB code) and source — the Marketing Dashboard. */
export interface LeadBreakdownRow {
  day: string;
  propertyId: string | null;
  propertyName: string | null;
  status: string;
  source: "META" | "GOOGLE" | "DATA" | "OTHER";
  count: number;
}
export function apiGetLeadBreakdown(filters: Pick<LeadListFilters, "dateFrom" | "dateTo" | "sourceBucket" | "excludeBulkUpload">): Promise<LeadBreakdownRow[]> {
  const qs = buildLeadFilterParams(filters).toString();
  return request<LeadBreakdownRow[]>(`/api/v1/leads/breakdown${qs ? `?${qs}` : ""}`);
}

// LeadDrillDownPanel's Campaign filter dropdown — distinct campaign names
// for the same scope/filters as whatever the panel is currently showing.
export function apiGetDistinctCampaigns(filters: LeadListFilters = {}): Promise<string[]> {
  const params = buildLeadFilterParams(filters);
  const qs = params.toString();
  const path = `/api/v1/leads/campaigns${qs ? `?${qs}` : ""}`;
  return cachedRead(path, LEAD_AREAS, () => request<string[]>(path));
}

// Numbers a few pages used to count from the full lead list (leadPageCounts.ts),
// over the caller's own Leads-page leads. `search`: RNR Analysis' name search.
export function apiGetLeadPageCounts<P extends LeadPageCountsPart>(part: P, search?: string): Promise<LeadPageCounts[P]> {
  const params = new URLSearchParams({ part });
  if (search) params.set("search", search);
  const path = `/api/v1/leads/page-counts?${params.toString()}`;
  return cachedRead(path, LEAD_AREAS, () => request<LeadPageCounts[P]>(path));
}

// Leads Analytics tab's own filter set (LeadDashboard.tsx) — Property
// instead of status/assignedAgentId/search, since this tab filters
// per-agent, not per-status. excludeBulkUpload is kept to make this tab
// count Meta/Google/qualified-Data-Calling leads only, same as the plain
// Leads tab — a Data Calling lead still sitting unqualified (source
// "Bulk Upload") has no business in these numbers.
export interface LeadAnalyticsStatsFilters {
  propertyId?: string[];
  campaign?: string[];
  dateFrom?: string;
  dateTo?: string;
  excludeBulkUpload?: boolean;
}
export interface AgentAnalyticsStats {
  assignedAgentId: string;
  total: number;
  qualified: number;
  unqualified: number;
  siteVisits: number;
}
// One row per agent instead of the full lead list — backs LeadDashboard.tsx's
// Analytics tab breakdown table (computeLeadStats/adminManagerRows), which
// still does the manager roll-up and "No manager assigned" bucketing
// client-side over this small per-agent array, same as apiGetLeadStats's
// 7 buckets above.
export function apiGetLeadAnalyticsStats(filters: LeadAnalyticsStatsFilters = {}): Promise<AgentAnalyticsStats[]> {
  const params = new URLSearchParams();
  filters.propertyId?.forEach(p => params.append("propertyId", p));
  filters.campaign?.forEach(c => params.append("campaign", c));
  if (filters.dateFrom) params.set("dateFrom", filters.dateFrom);
  if (filters.dateTo) params.set("dateTo", filters.dateTo);
  if (filters.excludeBulkUpload) params.set("excludeBulkUpload", "true");
  const qs = params.toString();
  return request<AgentAnalyticsStats[]>(`/api/v1/leads/analytics-stats${qs ? `?${qs}` : ""}`);
}

/** Leads Analytics' property card: one row per property (null = no property). */
export interface PropertyAnalyticsStats {
  propertyId: string | null;
  total: number;
  qualified: number;
  unqualified: number;
  siteVisits: number;
}

/** Same filters as apiGetLeadAnalyticsStats, plus the Member filter (assignedAgentId). */
function analyticsParams(filters: LeadAnalyticsStatsFilters & { assignedAgentId?: string[] }): string {
  const params = new URLSearchParams();
  filters.propertyId?.forEach(p => params.append("propertyId", p));
  filters.campaign?.forEach(c => params.append("campaign", c));
  filters.assignedAgentId?.forEach(a => params.append("assignedAgentId", a));
  if (filters.dateFrom) params.set("dateFrom", filters.dateFrom);
  if (filters.dateTo) params.set("dateTo", filters.dateTo);
  if (filters.excludeBulkUpload) params.set("excludeBulkUpload", "true");
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export function apiGetLeadAnalyticsPropertyStats(filters: LeadAnalyticsStatsFilters & { assignedAgentId?: string[] } = {}): Promise<PropertyAnalyticsStats[]> {
  return request<PropertyAnalyticsStats[]>(`/api/v1/leads/analytics-stats-by-property${analyticsParams(filters)}`);
}

/** RNR Analysis averages from the Call button's records (null = nothing to average yet). */
export function apiGetRnrCallAverages(filters: LeadAnalyticsStatsFilters & { assignedAgentId?: string[] } = {}): Promise<{ callsPerLeadPerDay: number | null; callsBeforeDead: number | null }> {
  return request(`/api/v1/leads/rnr-call-averages${analyticsParams(filters)}`);
}

export interface AgentReportStats {
  assigned: number;
  contacted: number;
  qualified: number;
  siteVisits: number;
  bookingValue: number;
  bookingCount: number;
  allocatedSpend: number;
  missedLeads: number;
  missedFollowups: number;
  // Manager/Admin-only (migration 047) — undefined for a Member viewing
  // their own report.
  totalMissedTasks?: number;
}
// Backs the Agent report tab's 4 funnel KPI cards, booking value/count,
// campaign-attributed spend, and missed-lead/missed-follow-up counts
// (AgentReports.tsx) for one agent at a time — pass that agent's user id
// as the single-element assignedAgentId array (same shape GET /leads/stats
// already takes). ROI stays client-side (one division of bookingValue/
// allocatedSpend). Each KPI card's own drill-down popup still reads real
// lead/follow-up rows from the bulk arrays — only the numbers moved here.
export function apiGetAgentReportStats(assignedAgentId: string, dateFrom?: string, dateTo?: string): Promise<AgentReportStats> {
  const params = new URLSearchParams();
  params.set("assignedAgentId", assignedAgentId);
  if (dateFrom) params.set("dateFrom", dateFrom);
  if (dateTo) params.set("dateTo", dateTo);
  return request<AgentReportStats>(`/api/v1/leads/report-stats?${params.toString()}`);
}

export interface ManagerReportAgentStats {
  assignedAgentId: string;
  leadsCount: number;
  spend: number;
  bookingValue: number;
  missedCount: number;
  missedFollowups: number;
}
// Backs ManagerReports.tsx — one row per agent (manager or direct report
// alike). The Individual/Team/Combined split and per-member breakdown
// stay client-side, summing a manager's own row with their direct
// reports' rows, same pattern LeadDashboard.tsx's Analytics tab already
// uses for its own per-agent rollup.
/** Source / Property filters a report can add (same formats as the leads list). */
export interface ReportSourcePropertyFilters {
  sourceBucket?: MarketingSource[];
  propertyId?: string[];
  noProperty?: boolean;
}

function appendSourcePropertyParams(params: URLSearchParams, f: ReportSourcePropertyFilters | undefined): void {
  f?.sourceBucket?.forEach(s => params.append("sourceBucket", s));
  f?.propertyId?.forEach(id => params.append("propertyId", id));
  if (f?.noProperty) params.set("noProperty", "true");
}

export function apiGetManagerReportStats(dateFrom?: string, dateTo?: string, extra?: ReportSourcePropertyFilters): Promise<ManagerReportAgentStats[]> {
  const params = new URLSearchParams();
  if (dateFrom) params.set("dateFrom", dateFrom);
  if (dateTo) params.set("dateTo", dateTo);
  appendSourcePropertyParams(params, extra);
  const qs = params.toString();
  return request<ManagerReportAgentStats[]>(`/api/v1/leads/manager-report-stats${qs ? `?${qs}` : ""}`);
}

export function apiGetLead(leadId: string): Promise<ApiLeadRow> {
  return request<ApiLeadRow>(`/api/v1/leads/${leadId}`);
}

export interface CreateLeadApiInput {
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

export function apiCreateLead(input: CreateLeadApiInput): Promise<ApiLeadRow> {
  return request<ApiLeadRow>("/api/v1/leads", { method: "POST", body: JSON.stringify(input) });
}

// Admin CRM Data Calling's bulk Excel upload (Name + Mobile Number only) —
// ADMIN-only. Property mode distributes rows across that property's
// configured Round Robin/Percentage team; Agent mode round-robins rows
// evenly across every selected agent. See Taskezy-Server/leads.service.ts's
// bulkImportLeads for the full assignment/fallback logic.
export interface BulkImportLeadsApiInput {
  // Data Calling's free-text batch label — omit for the main CRM Leads
  // page's own bulk upload, which has no equivalent concept.
  subSource?: string;
  // A real lead channel (e.g. "Meta Ads") — omitted defaults to "Bulk
  // Upload" server-side, Data Calling's own behavior. Passing a real value
  // here is what keeps these leads out of Data Calling and inside the
  // normal CRM Leads pipeline (see leads.service.ts's bulkImportLeads).
  source?: string;
  // One batch-level choice from the precheck flow below — true re-attaches
  // a matched row's archived notes/call history onto the newly created
  // lead; omitted/false just creates it fresh.
  restoreArchivedMatches?: boolean;
  assignmentMode: "PROPERTY" | "AGENT";
  propertyId?: string;
  // Data Calling's own property tag for the whole file — stored only, never picks agents.
  dataCallingPropertyId?: string;
  agentIds?: string[];
  leads: { name: string; phone: string; email?: string }[];
}
export interface BulkImportLeadsApiResult {
  created: number;
  duplicates: number;
  skipped: { row: number; reason: string }[];
  restored: number;
}
// Queued server-side (Taskezy-Server/src/jobs/queue.ts's bulk-import-leads
// worker) since a real upload can be 100k+ rows — this just hands the file
// off and returns a jobId; apiGetBulkImportStatus is polled for the result.
export function apiStartBulkImportLeads(input: BulkImportLeadsApiInput): Promise<{ jobId: string }> {
  return request<{ jobId: string }>("/api/v1/leads/bulk-import", { method: "POST", body: JSON.stringify(input) });
}
export interface JobStatus<T> {
  state: "created" | "retry" | "active" | "completed" | "cancelled" | "failed";
  result?: T;
}
export function apiGetBulkImportStatus(jobId: string): Promise<JobStatus<BulkImportLeadsApiResult>> {
  return request<JobStatus<BulkImportLeadsApiResult>>(`/api/v1/leads/bulk-import/${jobId}/status`);
}

export interface BulkImportPrecheckResult {
  totalRows: number;
  activeDuplicateCount: number;
  archivedMatchCount: number;
  archivedMatchesPreview: { name: string; phone: string; deletedAt: string; deletedByName: string }[];
}
// Run before the real import — tells the upload modal how many rows match
// a previously-deleted lead, so it can ask once (not per-row) whether to
// restore their archived history. Synchronous, not queued (a couple of
// indexed reads, far lighter than the real import).
export function apiPrecheckBulkImportLeads(leads: { name: string; phone: string }[]): Promise<BulkImportPrecheckResult> {
  return request<BulkImportPrecheckResult>("/api/v1/leads/bulk-import/precheck", { method: "POST", body: JSON.stringify({ leads }) });
}

// Shared by every queued bulk lead action (import/delete/reassign — see
// Taskezy-Server/src/jobs/queue.ts) — polls a job's status endpoint until
// pg-boss marks it settled, then returns its result or throws. 2s is
// frequent enough to feel responsive without hammering the API for a job
// that can run for several seconds.
export async function pollJob<T>(getStatus: () => Promise<JobStatus<T>>): Promise<T> {
  let status = await getStatus();
  while (status.state === "created" || status.state === "retry" || status.state === "active") {
    await new Promise(resolve => setTimeout(resolve, 2000));
    status = await getStatus();
  }
  // The job's changes landed after its start request cleared the saved copies.
  clearReadCache();
  if (status.state !== "completed" || status.result === undefined) {
    throw new Error("The request failed — please try again.");
  }
  return status.result;
}

export function apiUpdateLeadStatus(
  leadId: string,
  statusCode: string,
  /** After a WhatsApp message: keep the lead's scheduled call. */
  keepSchedule?: boolean
): Promise<ApiLeadRow> {
  return request<ApiLeadRow>(`/api/v1/leads/${leadId}/status`, {
    method: "PATCH",
    body: JSON.stringify({ statusCode, ...(keepSchedule ? { keepSchedule: true } : {}) })
  });
}

// Data Calling's own, independent field (migration 030) — separate
// endpoint from status above, no transition rules between them. The note is
// required and saved as the lead's note; callSubStatus is required for
// Connected and Not Reachable, none for Call Back / RNR (migration 068).
export function apiUpdateCallStatus(
  leadId: string,
  callStatus: "Connected" | "Call Back" | "RNR" | "Not Reachable",
  callSubStatus: string | null | undefined,
  note: string
): Promise<ApiLeadRow> {
  return request<ApiLeadRow>(`/api/v1/leads/${leadId}/call-status`, {
    method: "PATCH",
    body: JSON.stringify(callSubStatus !== undefined ? { callStatus, callSubStatus, note } : { callStatus, note })
  });
}

export interface EditLeadApiInput {
  name?: string;
  email?: string;
  source?: string;
  campaign?: string;
  propertyId?: string | null;
  leadScore?: number;
}

export function apiEditLead(leadId: string, input: EditLeadApiInput): Promise<ApiLeadRow> {
  return request<ApiLeadRow>(`/api/v1/leads/${leadId}`, { method: "PATCH", body: JSON.stringify(input) });
}

export function apiReassignLead(leadId: string, newAgentId: string, note: string): Promise<ApiLeadRow> {
  return request<ApiLeadRow>(`/api/v1/leads/${leadId}/reassign`, {
    method: "PATCH",
    body: JSON.stringify({ newAgentId, note })
  });
}

/** Which of a lead's two property fields: the main Properties list, or Data Calling's own list. */
export type LeadPropertyKind = "MAIN" | "DATA_CALLING";

/** Admin / manager: link the lead to a property, change it, or clear it (null). Logged in Activity History. */
export function apiSetLeadProperty(leadId: string, propertyId: string | null, kind: LeadPropertyKind = "MAIN"): Promise<ApiLeadRow> {
  return request<ApiLeadRow>(`/api/v1/leads/${leadId}/property`, {
    method: "PATCH",
    body: JSON.stringify({ propertyId, kind })
  });
}


export function apiUpdateLeadNote(leadId: string, note: string): Promise<ApiLeadRow> {
  return request<ApiLeadRow>(`/api/v1/leads/${leadId}/notes`, {
    method: "PATCH",
    body: JSON.stringify({ note })
  });
}

/**
 * Deletes a lead. `fromDataCalling`: the Data Calling page's Delete — a lead
 * that is also in Leads (qualified) is only removed from Data Calling.
 */
export function apiDeleteLead(leadId: string, opts: { fromDataCalling?: boolean } = {}): Promise<{ deleted: boolean; removedFromDataCalling?: boolean }> {
  return request<{ deleted: boolean; removedFromDataCalling?: boolean }>(
    `/api/v1/leads/${leadId}${opts.fromDataCalling ? "?from=data-calling" : ""}`,
    { method: "DELETE" }
  );
}

export interface BulkDeleteLeadsApiResult {
  requested: number;
  deleted: number;
  notFound: number;
  blocked: { id: string; reason: string }[];
  /** From the Data Calling page: qualified leads only removed from Data Calling, kept in Leads. */
  removedFromDataCalling?: string[];
}
// Queued server-side (Taskezy-Server/src/jobs/queue.ts's bulk-delete-leads
// worker); this still resolves to the final result like a normal await, so
// callers (LeadDashboard/data-calling) needed no changes.
export async function apiBulkDeleteLeads(leadIds: string[], opts: { fromDataCalling?: boolean } = {}): Promise<BulkDeleteLeadsApiResult> {
  const { jobId } = await request<{ jobId: string }>("/api/v1/leads/bulk-delete", {
    method: "POST",
    body: JSON.stringify({ leadIds, ...(opts.fromDataCalling ? { from: "DATA_CALLING" } : {}) })
  });
  return pollJob<BulkDeleteLeadsApiResult>(() =>
    request<JobStatus<BulkDeleteLeadsApiResult>>(`/api/v1/leads/bulk-delete/${jobId}/status`)
  );
}

export interface BulkReassignLeadsApiResult {
  requested: number;
  moved: number;
  skipped: number;
  failed: { id: string; reason: string }[];
}
// Queued (bulk-reassign-leads worker) — backs both pages' bulk Assign/
// Reshuffle actions, replacing what used to be one apiReassignLead call per
// selected lead fired directly from the browser.
export async function apiBulkReassignLeads(leadIds: string[], newAgentId: string, note?: string): Promise<BulkReassignLeadsApiResult> {
  const { jobId } = await request<{ jobId: string }>("/api/v1/leads/bulk-reassign", {
    method: "POST",
    body: JSON.stringify({ leadIds, newAgentId, note })
  });
  return pollJob<BulkReassignLeadsApiResult>(() =>
    request<JobStatus<BulkReassignLeadsApiResult>>(`/api/v1/leads/bulk-reassign/${jobId}/status`)
  );
}

export interface BulkSetLeadPropertyApiResult {
  requested: number;
  updated: number;
  skipped: number;
  failed: { id: string; reason: string }[];
}
// Queued (bulk-set-property worker) — the main CRM Leads page's bulk
// "Change Property" toolbar action. Admin always allowed; a Manager needs
// the Access Control toggle (Settings > Manage Users, Super Admin only) —
// a 403 here means it's off for them.
export async function apiBulkSetLeadProperty(leadIds: string[], propertyId: string | null, note?: string, kind: LeadPropertyKind = "MAIN"): Promise<BulkSetLeadPropertyApiResult> {
  const { jobId } = await request<{ jobId: string }>("/api/v1/leads/bulk-set-property", {
    method: "POST",
    body: JSON.stringify({ leadIds, propertyId, note, kind })
  });
  return pollJob<BulkSetLeadPropertyApiResult>(() =>
    request<JobStatus<BulkSetLeadPropertyApiResult>>(`/api/v1/leads/bulk-set-property/${jobId}/status`)
  );
}

export function apiVerifyLeadKyc(leadId: string): Promise<ApiLeadRow> {
  return request<ApiLeadRow>(`/api/v1/leads/${leadId}/kyc`, { method: "PATCH" });
}

export interface SearchLeadsByPhonesApiResult {
  matched: ApiLeadRow[];
  /** Exactly what was typed/pasted/uploaded — not the normalized form — for every number that didn't match a lead (including ones that weren't even valid phone numbers). Independent of page/pageSize. */
  notFound: string[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}
// Admin-only Leads page feature — paste or upload a list of phone numbers;
// shows as a real filter on the Leads table (not a popup list), same
// page/pageSize shape as apiListLeadsPage so the table's own pagination
// controls work unchanged against it. Not queued — a single indexed
// = ANY(...) lookup, fast even at the 2000-number cap, sliced in memory.
export function apiSearchLeadsByPhones(phones: string[], page: number, pageSize: number): Promise<SearchLeadsByPhonesApiResult> {
  return request<SearchLeadsByPhonesApiResult>("/api/v1/leads/search-by-phones", {
    method: "POST",
    body: JSON.stringify({ phones, page, pageSize })
  });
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
  /** Access Control toggles (Settings > Manage Users, Super Admin only). Only populated by apiListUsersPage. */
  can_bulk_upload_crm_leads?: boolean;
  can_bulk_change_lead_property?: boolean;
}

export function apiListUsers(): Promise<ApiUserDirectoryEntry[]> {
  return request<ApiUserDirectoryEntry[]>("/api/v1/users");
}

// Real server-side pagination for the admin Settings "Manage Users" table —
// mirrors apiListLeadsPage's shape. Passing page/pageSize is what opts the
// backend into the paginated response at all (see users.routes.ts); every
// other consumer of users (dropdowns, name resolution, AppContext's bulk
// load) keeps calling the bare apiListUsers() above and is untouched.
export interface UserListFilters {
  search?: string;
  /** CRM Manage Users stat card filter. */
  group?: "crm" | "admin" | "sales-managers" | "sales-agents";
  /** Defaults to ACTIVE server-side when omitted. */
  status?: "ACTIVE" | "INACTIVE";
}

export interface UsersPageResult {
  rows: ApiUserDirectoryEntry[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export async function apiListUsersPage(
  page: number,
  pageSize: number,
  filters: UserListFilters = {}
): Promise<UsersPageResult> {
  const params = new URLSearchParams();
  params.set("page", String(page));
  params.set("pageSize", String(pageSize));
  if (filters.search) params.set("search", filters.search);
  if (filters.group) params.set("group", filters.group);
  if (filters.status) params.set("status", filters.status);
  const { data, meta } = await requestWithMeta<ApiUserDirectoryEntry>(`/api/v1/users?${params.toString()}`);
  return {
    rows: data,
    page: meta?.page ?? page,
    pageSize: meta?.pageSize ?? pageSize,
    totalCount: meta?.totalCount ?? data.length,
    totalPages: meta?.totalPages ?? 1
  };
}

export interface ApiFullUser extends ApiUserDirectoryEntry {
  phone_number: string | null;
  employment_type: string | null;
  status: string;
  created_at: string;
}

export interface CreateUserApiInput {
  firstName: string;
  lastName?: string;
  email: string;
  phoneNumber?: string;
  designation?: string;
  role: "ADMIN" | "FINANCE" | "AGENT";
  roleType?: "MANAGER" | "MEMBER";
  employmentType?: "FULL_TIME" | "FREELANCER" | "INTERN" | "AGENCY";
  department?: "SALES" | "TECH" | "MARKETING" | "FINANCE" | "HR";
  managerId?: string;
  password: string;
}

export function apiCreateUser(input: CreateUserApiInput): Promise<ApiFullUser> {
  return request<ApiFullUser>("/api/v1/users", { method: "POST", body: JSON.stringify(input) });
}

export interface EditUserApiInput {
  /** Gives or removes Admin access; Super Admin only. */
  role?: "ADMIN" | "AGENT";
  firstName?: string;
  lastName?: string;
  email?: string;
  designation?: string;
  roleType?: "MANAGER" | "MEMBER";
  department?: "SALES" | "TECH" | "MARKETING" | "FINANCE" | "HR";
  status?: "ACTIVE" | "INACTIVE";
  managerId?: string | null;
  // Super-Admin-only fields — the server rejects either from any other admin.
  canBulkUploadCrmLeads?: boolean;
  canBulkChangeLeadProperty?: boolean;
}

export function apiEditUser(userId: string, input: EditUserApiInput): Promise<ApiFullUser> {
  return request<ApiFullUser>(`/api/v1/users/${userId}`, { method: "PATCH", body: JSON.stringify(input) });
}

export function apiResetUserPassword(userId: string, newPassword: string): Promise<{ passwordReset: boolean }> {
  return request<{ passwordReset: boolean }>(`/api/v1/users/${userId}/password`, {
    method: "PATCH",
    body: JSON.stringify({ newPassword })
  });
}

// Self-service password change for the currently logged-in user (e.g. the
// forced-reset screen) — distinct from apiResetUserPassword above, which is
// admin-acting-on-another-user and doesn't require the current password.
// The server answers with a fresh access token (the old one may still be
// flagged as "must reset password", which the API refuses) — switch to it.
export async function apiChangePassword(currentPassword: string, newPassword: string): Promise<{ passwordChanged: boolean }> {
  const data = await request<{ passwordChanged: boolean; accessToken?: string }>("/api/v1/auth/password", {
    method: "PATCH",
    body: JSON.stringify({ currentPassword, newPassword })
  });
  if (data.accessToken) setAccessToken(data.accessToken);
  return { passwordChanged: data.passwordChanged };
}

/** Make a user Inactive — one-way; nothing they hold moves. Users are never deleted. */
export function apiDeactivateUser(userId: string): Promise<{ deactivated: boolean }> {
  return request<{ deactivated: boolean }>(`/api/v1/users/${userId}/deactivate`, { method: "POST", body: JSON.stringify({}) });
}

// --- Properties ---
export interface ApiPropertyRow {
  id: string;
  name: string;
  developer: string;
  location: string;
  locality: string | null;
  zone: string | null;
  price_value: string | null;
  price_type: "ABSOLUTE" | "STARTING_FROM" | null;
  property_type: string;
  property_status: string | null;
  description: string | null;
  possession_date: string | null;
  land_parcel: string | null;
  towers: string | null;
  structure: string | null;
  amenities: string[] | null;
  contact_number: string | null;
  map_url: string | null;
  website_url: string | null;
  brochure_url: string | null;
  lead_registration_url: string | null;
  tags: string[] | null;
  media_file_names: string[] | null;
  team_assignment_mode: "ALL_MEMBERS" | "CUSTOM_MEMBERS";
  lead_assignment_mode: "ROUND_ROBIN" | "PERCENTAGE" | null;
  // LEADS (main list) or DATA_CALLING (Data Calling's own list — no team, campaigns or sheets).
  kind: PropertyKind;
  created_at: string;
  team_members: { userId: string; name: string; percentage: number | null }[];
}
// Server caps pageSize at 500 (see properties.schema.ts) — a real safety
// limit, not something to raise just to fetch everything in one request.
const MAX_PROPERTY_PAGE_SIZE = 500;

// Pages through every property and concatenates the results — the same
// "fetch everything" bridge apiListAllLeads is for leads, kept for
// AppContext's bulk load, which other features (AddLeadModal's property
// picker, LeadDashboard's property filter, AddPropertyModal) still read as
// one full array. Properties are headcount/inventory-bounded (far smaller
// than leads), so this is expected to resolve in a single round trip in
// practice; it still loops instead of assuming that, so it keeps working
// if that ever stops being true.
export async function apiListProperties(): Promise<ApiPropertyRow[]> {
  const all: ApiPropertyRow[] = [];
  let page = 1;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const { data, meta } = await requestWithMeta<ApiPropertyRow>(`/api/v1/properties?page=${page}&pageSize=${MAX_PROPERTY_PAGE_SIZE}`);
    all.push(...data);
    if (!meta || page >= meta.totalPages) break;
    page += 1;
  }
  return all;
}

// Real server-side pagination for the admin Properties table — mirrors
// apiListLeadsPage's shape. search matches name/developer/location;
// propertyType is a repeated-query-param multi-select matching ANY of a
// property's own (comma-joined) types; sortDir controls created_at order.
export type PropertyKind = "LEADS" | "DATA_CALLING";

export interface PropertyListFilters {
  search?: string;
  propertyType?: string[];
  sortDir?: "asc" | "desc";
  /** Omitted = LEADS (server default). */
  kind?: PropertyKind;
}

function buildPropertyFilterParams(filters: PropertyListFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.search) params.set("search", filters.search);
  filters.propertyType?.forEach(t => params.append("propertyType", t));
  if (filters.sortDir) params.set("sortDir", filters.sortDir);
  if (filters.kind) params.set("kind", filters.kind);
  return params;
}

export interface PropertiesPageResult {
  rows: ApiPropertyRow[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export async function apiListPropertiesPage(
  page: number,
  pageSize: number,
  filters: PropertyListFilters = {}
): Promise<PropertiesPageResult> {
  const params = buildPropertyFilterParams(filters);
  params.set("page", String(page));
  params.set("pageSize", String(pageSize));
  const { data, meta } = await requestWithMeta<ApiPropertyRow>(`/api/v1/properties?${params.toString()}`);
  return {
    rows: data,
    page: meta?.page ?? page,
    pageSize: meta?.pageSize ?? pageSize,
    totalCount: meta?.totalCount ?? data.length,
    totalPages: meta?.totalPages ?? 1
  };
}

export interface PropertyApiInput {
  name: string;
  developer: string;
  location: string;
  locality?: string;
  zone?: string;
  priceValue?: number;
  priceType?: "ABSOLUTE" | "STARTING_FROM";
  propertyType: string;
  propertyStatus?: string;
  description?: string;
  possessionDate?: string;
  landParcel?: string;
  towers?: string;
  structure?: string;
  amenities?: string[];
  contactNumber?: string;
  mapUrl?: string;
  websiteUrl?: string;
  brochureUrl?: string;
  leadRegistrationUrl?: string;
  tags?: string[];
  mediaFileNames?: string[];
  teamAssignmentMode?: "ALL_MEMBERS" | "CUSTOM_MEMBERS";
  leadAssignmentMode?: "ROUND_ROBIN" | "PERCENTAGE";
  // Only on create — a property can't move between lists afterwards.
  kind?: PropertyKind;
}

export function apiCreateProperty(input: PropertyApiInput): Promise<ApiPropertyRow> {
  return request<ApiPropertyRow>("/api/v1/properties", { method: "POST", body: JSON.stringify(input) });
}

// Meta ad campaigns linked to a property — matched by campaign name against
// leads.campaign on real incoming Meta leads (see meta.lead-ingest.ts).
export function apiGetMetaCampaignSuggestions(): Promise<string[]> {
  return request<string[]>("/api/v1/properties/meta-campaign-suggestions");
}

export type ApiCampaignListRefreshResult =
  | { refreshed: true; meta: number; google: number }
  | { refreshed: false; reason: "in-progress" | "cooldown" };

export interface ApiWaitingLead {
  id: string;
  name: string;
  phone: string;
  campaign: string | null;
  created_at: string;
  from_sheet: boolean;
  held_by: string;
}

/** Leads waiting on an admin because this property's campaign / sheet tab wasn't linked yet. Preview only. Admin only. */
export function apiGetLeadsWaitingForProperty(propertyId: string): Promise<{ leads: ApiWaitingLead[]; canAssign: boolean }> {
  return request<{ leads: ApiWaitingLead[]; canAssign: boolean }>(`/api/v1/properties/${propertyId}/waiting-leads`);
}

/** Right after saving a property's links: moves every lead that was waiting for them to the property's team. Admin only. */
export function apiAutoAssignLeadsWaitingForProperty(propertyId: string): Promise<{ assigned: number; skipped: number; noTeam: boolean }> {
  return request<{ assigned: number; skipped: number; noTeam: boolean }>(`/api/v1/properties/${propertyId}/waiting-leads/auto-assign`, {
    method: "POST"
  });
}

/** Assigns the confirmed waiting leads to the property's team. Admin only. */
export function apiAssignLeadsWaitingForProperty(propertyId: string, leadIds: string[]): Promise<{ assigned: number; skipped: number }> {
  return request<{ assigned: number; skipped: number }>(`/api/v1/properties/${propertyId}/waiting-leads/assign`, {
    method: "POST",
    body: JSON.stringify({ leadIds })
  });
}

/** Pulls the latest Meta + Google campaign lists now (campaign pickers' Refresh button). Admin only. */
export function apiRefreshCampaignLists(): Promise<ApiCampaignListRefreshResult> {
  return request<ApiCampaignListRefreshResult>("/api/v1/properties/campaigns/refresh", { method: "POST" });
}

export function apiGetPropertyMetaCampaigns(propertyId: string): Promise<string[]> {
  return request<string[]>(`/api/v1/properties/${propertyId}/meta-campaigns`);
}

export function apiSetPropertyMetaCampaigns(propertyId: string, campaignNames: string[]): Promise<string[]> {
  return request<string[]>(`/api/v1/properties/${propertyId}/meta-campaigns`, {
    method: "PUT",
    body: JSON.stringify({ campaignNames })
  });
}

// Google ad campaigns linked to a property — same name-matching idea as Meta,
// except suggestions come from the synced google_ads_campaigns cache (no
// lead-ingest webhook for Google, spend-sync only).
export function apiGetGoogleCampaignSuggestions(): Promise<string[]> {
  return request<string[]>("/api/v1/properties/google-campaign-suggestions");
}

export function apiGetPropertyGoogleCampaigns(propertyId: string): Promise<string[]> {
  return request<string[]>(`/api/v1/properties/${propertyId}/google-campaigns`);
}

export function apiSetPropertyGoogleCampaigns(propertyId: string, campaignNames: string[]): Promise<string[]> {
  return request<string[]>(`/api/v1/properties/${propertyId}/google-campaigns`, {
    method: "PUT",
    body: JSON.stringify({ campaignNames })
  });
}

// --- Google Ads lead-form sheet linking (see modules/sheet-import) ---
// Same shape as the Meta/Google campaign linking above, except suggestions
// come from every sheet source name actually seen on an incoming lead (no
// sync job auto-discovers these the way ad campaigns get discovered).
export function apiGetSheetSourceSuggestions(): Promise<string[]> {
  return request<string[]>("/api/v1/properties/sheet-source-suggestions");
}

export function apiGetPropertySheetSources(propertyId: string): Promise<string[]> {
  return request<string[]>(`/api/v1/properties/${propertyId}/sheet-sources`);
}

export function apiSetPropertySheetSources(propertyId: string, sheetSourceNames: string[]): Promise<string[]> {
  return request<string[]>(`/api/v1/properties/${propertyId}/sheet-sources`, {
    method: "PUT",
    body: JSON.stringify({ sheetSourceNames })
  });
}

export function apiSetPropertyTeamMembers(
  propertyId: string,
  members: { userId: string; percentage?: number }[]
): Promise<ApiPropertyRow> {
  return request<ApiPropertyRow>(`/api/v1/properties/${propertyId}/team-members`, {
    method: "PUT",
    body: JSON.stringify({ members })
  });
}

export function apiEditProperty(propertyId: string, input: Partial<PropertyApiInput>): Promise<ApiPropertyRow> {
  return request<ApiPropertyRow>(`/api/v1/properties/${propertyId}`, { method: "PATCH", body: JSON.stringify(input) });
}

export function apiDeleteProperty(propertyId: string): Promise<{ deleted: boolean }> {
  return request<{ deleted: boolean }>(`/api/v1/properties/${propertyId}`, { method: "DELETE" });
}

// --- Resale units ---
export interface ApiResaleUnitRow {
  id: string;
  property_name: string;
  builder: string | null;
  location: string | null;
  price: string | null;
  description: string | null;
  listed_by: string | null;
  contact_number: string | null;
}
// Server caps pageSize at 500 (see resale-units.routes.ts) — a real safety
// limit, not something to raise just to fetch everything in one request.
const MAX_RESALE_UNIT_PAGE_SIZE = 500;

// Pages through every resale unit and concatenates the results — same
// "fetch everything" bridge as apiListProperties, kept for AppContext's bulk
// load (other features read the full resaleUnits array from context).
export async function apiListResaleUnits(): Promise<ApiResaleUnitRow[]> {
  const all: ApiResaleUnitRow[] = [];
  let page = 1;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const { data, meta } = await requestWithMeta<ApiResaleUnitRow>(`/api/v1/resale-units?page=${page}&pageSize=${MAX_RESALE_UNIT_PAGE_SIZE}`);
    all.push(...data);
    if (!meta || page >= meta.totalPages) break;
    page += 1;
  }
  return all;
}

// Real server-side pagination for the admin Resale Units table — mirrors
// apiListLeadsPage's shape. search matches property/builder/location,
// builder matches the page's existing Builder dropdown exactly ("All" means
// omit this field entirely).
export interface ResaleUnitListFilters {
  search?: string;
  builder?: string;
}

function buildResaleUnitFilterParams(filters: ResaleUnitListFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.search) params.set("search", filters.search);
  if (filters.builder) params.set("builder", filters.builder);
  return params;
}

export interface ResaleUnitsPageResult {
  rows: ApiResaleUnitRow[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export async function apiListResaleUnitsPage(
  page: number,
  pageSize: number,
  filters: ResaleUnitListFilters = {}
): Promise<ResaleUnitsPageResult> {
  const params = buildResaleUnitFilterParams(filters);
  params.set("page", String(page));
  params.set("pageSize", String(pageSize));
  const { data, meta } = await requestWithMeta<ApiResaleUnitRow>(`/api/v1/resale-units?${params.toString()}`);
  return {
    rows: data,
    page: meta?.page ?? page,
    pageSize: meta?.pageSize ?? pageSize,
    totalCount: meta?.totalCount ?? data.length,
    totalPages: meta?.totalPages ?? 1
  };
}

export interface CreateResaleUnitApiInput {
  propertyName: string;
  builder?: string;
  location?: string;
  price?: string;
  description?: string;
  listedBy?: string;
  contactNumber?: string;
}

export function apiCreateResaleUnit(input: CreateResaleUnitApiInput): Promise<ApiResaleUnitRow> {
  return request<ApiResaleUnitRow>("/api/v1/resale-units", { method: "POST", body: JSON.stringify(input) });
}

// --- Followups ---
export interface ApiFollowupRow {
  id: string;
  scheduled_at: string;
  status: "MISSED" | "UPCOMING" | "COMPLETED";
  lead_id: string | null;
  lead_name: string;
  phone: string | null;
  call_type: "CALLBACK" | "MEETING" | "SITE_VISIT";
  assigned_to_id: string;
  assigned_to_name: string;
  due_notified_at: string | null;
  violation_notified_at: string | null;
  /** The lead's missed_task_count — Admins/Managers only (server leaves it out for agents). */
  lead_missed_count?: number | null;
}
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
  /** Data Calling lead (source "Bulk Upload"). Missing from older servers — treat as false. */
  /** Admins/Managers only (server leaves it out for agents). */
  missedCount?: number;
  isDataCalling?: boolean;
  /** Lead reached Followup / Site Visit — RNR, Dead Lead and Call Back are off. */
  reachedStage?: boolean;
  /** Data Calling leads' own call status / Qualified-Unqualified. */
  callStatus?: string | null;
  callSubStatus?: string | null;
}
// Backs the sales dashboard's Pending Tasks queue (SalesPendingTasksTable/
// TeamTasksTable/TaskInsightsCharts) — the server-side merge of open
// follow-ups + actionable-status leads with no open follow-up (see
// Taskezy-Server/src/modules/tasks/tasks.routes.ts), already scoped to
// whatever the caller is allowed to see. Bucketing (missed/pending/
// upcoming) stays client-side — see lib/salesPendingTasks.ts's
// applyTaskBuckets — since it needs to update live every 30s.
export function apiGetPendingTasks(): Promise<ApiPendingTaskRow[]> {
  return request<ApiPendingTaskRow[]>("/api/v1/tasks/pending");
}

// Real server-side pagination for a dedicated, specifically-filtered
// followups list — not used by the dashboard's merged task queues (see
// apiGetPendingTasks above) but available for any future table that renders
// raw follow-up rows (e.g. a single-status "Upcoming" or "Missed" list)
// instead of the derived, cross-referenced task view. Mirrors
// followups.schema's listFollowupsQuerySchema: `status` is a repeated-query-
// param multi-select over MISSED/UPCOMING/COMPLETED.
export interface FollowupListFilters {
  status?: ("MISSED" | "UPCOMING" | "COMPLETED")[];
  /** Every call ever missed, even if later handled or closed. */
  everMissed?: boolean;
  // "Just the follow-ups for these leads" — e.g. a drill-down table's
  // next-call-date column, without paging through every follow-up.
  leadId?: string[];
  // "Just this one agent's follow-ups" — e.g. a report's Missed Follow-ups
  // drill-down. Plain YYYY-MM-DD bounds on scheduled_at, same as dateFrom/
  // dateTo elsewhere.
  assignedToId?: string[];
  dateFrom?: string;
  dateTo?: string;
  /** A report's Source / Property filters, applied through each call's lead. */
  sourceBucket?: MarketingSource[];
  propertyId?: string[];
  noProperty?: boolean;
}

export interface FollowupsPageResult {
  rows: ApiFollowupRow[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export async function apiListFollowupsPage(
  page: number,
  pageSize: number,
  filters: FollowupListFilters = {}
): Promise<FollowupsPageResult> {
  const params = new URLSearchParams();
  filters.status?.forEach(s => params.append("status", s));
  if (filters.everMissed) params.set("everMissed", "true");
  filters.leadId?.forEach(id => params.append("leadId", id));
  filters.assignedToId?.forEach(id => params.append("assignedToId", id));
  if (filters.dateFrom) params.set("dateFrom", filters.dateFrom);
  if (filters.dateTo) params.set("dateTo", filters.dateTo);
  appendSourcePropertyParams(params, filters);
  params.set("page", String(page));
  params.set("pageSize", String(pageSize));
  const { data, meta } = await requestWithMeta<ApiFollowupRow>(`/api/v1/followups?${params.toString()}`);
  return {
    rows: data,
    page: meta?.page ?? page,
    pageSize: meta?.pageSize ?? pageSize,
    totalCount: meta?.totalCount ?? data.length,
    totalPages: meta?.totalPages ?? 1
  };
}

export interface CreateFollowupApiInput {
  scheduledAt: string;
  leadId?: string;
  leadName: string;
  phone?: string;
  callType: "CALLBACK" | "MEETING" | "SITE_VISIT";
  assignedToId: string;
  /** Why a site visit moved to a new date (Team Reports). */
  rescheduleReason?: string;
  /** Also add a line to the lead's Activity History (Schedule Call ▾). */
  logActivity?: boolean;
}

export function apiCreateFollowup(input: CreateFollowupApiInput): Promise<ApiFollowupRow> {
  return request<ApiFollowupRow>("/api/v1/followups", { method: "POST", body: JSON.stringify(input) });
}

// --- Call/WhatsApp attempts (mandatory post-contact feedback gate) ---
// CALL: native app only, closed by the real call-state plugin. WHATSAPP:
// web + app, closed by "did you send it?" self-report (no send-state API
// exists for WhatsApp on any platform). Same table/gate either way — see
// Taskezy-Server/migrations-archive/025_call_attempts.sql.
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

// CALL: called the moment the native call-state listener fires "call
// ended" — before the blocking feedback modal even renders, so the
// PENDING_FEEDBACK row exists even if the app is force-quit right after the
// call. WHATSAPP: called the moment the agent returns to Taskezy after the
// WhatsApp button opened wa.me.
export function apiCreateCallAttempt(input: { leadId: string; channel: "CALL" | "WHATSAPP"; startedAt?: string; durationSeconds?: number }): Promise<ApiCallAttemptRow> {
  return request<ApiCallAttemptRow>("/api/v1/call-attempts", { method: "POST", body: JSON.stringify(input) });
}

// Checked once on every app load/session-restore so the gate re-appears
// after a force-quit/relaunch, not just within the same in-memory session.
export function apiGetPendingCallAttempt(): Promise<ApiCallAttemptRow | null> {
  return request<ApiCallAttemptRow | null>("/api/v1/call-attempts/pending");
}

/** The feedback screen stopped responding: free the app and hold the feedback on its lead. */
export function apiHoldCallAttempt(id: string): Promise<ApiCallAttemptRow> {
  return request<ApiCallAttemptRow>(`/api/v1/call-attempts/${id}/hold`, { method: "POST" });
}

/** The feedback popup couldn't load its lead: tell the server why (logged only). Never throws. */
export function apiReportCallLeadLoadError(
  attemptId: string,
  details: { stage: string; attempt?: number; status?: number; message?: string; usedSavedCopy?: boolean }
): void {
  request(`/api/v1/call-attempts/${attemptId}/client-error`, { method: "POST", body: JSON.stringify(details) }).catch(() => { /* best effort */ });
}

export interface HeldCallFeedback {
  id: string;
  lead_id: string;
  lead_name: string | null;
  channel: "CALL" | "WHATSAPP";
  created_at: string;
}

/** This user's call feedback held on leads (filled later from the "Call feedback pending" bar). */
export function apiListHeldCallFeedback(): Promise<HeldCallFeedback[]> {
  return request<HeldCallFeedback[]>("/api/v1/call-attempts/held");
}

/** Reopen feedback held on a lead so the agent can fill it. */
export function apiResumeCallAttempt(id: string): Promise<ApiCallAttemptRow> {
  return request<ApiCallAttemptRow>(`/api/v1/call-attempts/${id}/resume`, { method: "POST" });
}

/** Has this lead had a site visit before? (asks for a Reschedule Reason when it has) */
export function apiGetSiteVisitHistory(leadId: string): Promise<{ hadSiteVisit: boolean }> {
  return request<{ hadSiteVisit: boolean }>(`/api/v1/followups/lead/${leadId}/site-visit-history`);
}

export function apiSubmitCallFeedback(id: string, input: { outcome: string; notes: string; scheduledAt?: string; rescheduleReason?: string }): Promise<ApiCallAttemptRow> {
  return request<ApiCallAttemptRow>(`/api/v1/call-attempts/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}

// Admin/Manager rescue for an agent who can never resolve the blocking
// feedback gate themselves (bad network, no valid time left to pick, etc.)
// — see call-attempts.routes.ts's own comment on /stuck and /force-complete.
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

export function apiForceCompleteCallAttempt(id: string): Promise<ApiCallAttemptRow> {
  return request<ApiCallAttemptRow>(`/api/v1/call-attempts/${id}/force-complete`, { method: "POST" });
}

// Has this lead already had a COMPLETED WhatsApp contact before? Used to
// make a later WhatsApp schedule optional instead of mandatory — see
// CallFeedbackGate.tsx.
export function apiHasWhatsAppScheduledBefore(leadId: string): Promise<{ scheduledBefore: boolean }> {
  return request<{ scheduledBefore: boolean }>(`/api/v1/call-attempts/lead/${leadId}/whatsapp-scheduled-before`);
}

// --- Attendance (derived view) ---
export interface ApiAttendanceRow {
  user_id: string;
  employee_name: string;
  email: string;
  designation: string | null;
  present_days: string;
  total_days: string;
  on_time_days: string;
  late_days: string;
}
// Server caps pageSize at 500 (see attendance.schema.ts) — a real safety
// limit, not something to raise just to fetch everything in one request.
const MAX_ATTENDANCE_PAGE_SIZE = 500;

// Pages through every attendance_view row and concatenates the results —
// same "fetch everything" bridge as apiListAllLeads/apiListResaleUnits, kept
// for AppContext's bulk load (other features, e.g. home/page.tsx's simple
// counts, read the full attendanceRecords array from context). The HRMS
// page's own attendance report table uses apiListAttendancePage below
// instead, which fetches exactly one page at a time.
export async function apiListAttendance(): Promise<ApiAttendanceRow[]> {
  const all: ApiAttendanceRow[] = [];
  let page = 1;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const { data, meta } = await requestWithMeta<ApiAttendanceRow>(`/api/v1/attendance?page=${page}&pageSize=${MAX_ATTENDANCE_PAGE_SIZE}`);
    all.push(...data);
    if (!meta || page >= meta.totalPages) break;
    page += 1;
  }
  return all;
}

// Real server-side pagination for the HRMS attendance report table — mirrors
// apiListLeadsPage. attendance_view has no filters today (just a page/size
// over every employee's tally, ordered by employee_name), so this skips the
// filters param apiListLeadsPage carries.
export interface AttendancePageResult {
  rows: ApiAttendanceRow[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export async function apiListAttendancePage(page: number, pageSize: number): Promise<AttendancePageResult> {
  const { data, meta } = await requestWithMeta<ApiAttendanceRow>(`/api/v1/attendance?page=${page}&pageSize=${pageSize}`);
  return {
    rows: data,
    page: meta?.page ?? page,
    pageSize: meta?.pageSize ?? pageSize,
    totalCount: meta?.totalCount ?? data.length,
    totalPages: meta?.totalPages ?? 1
  };
}

// --- Reimbursement claims ---
export interface ApiReimbursementRow {
  id: string;
  title: string;
  claim_type: string;
  amount: string;
  status: "PENDING" | "PAID" | "REJECTED";
  claim_date: string;
  agent_id: string;
  agent_name: string;
  notes: string | null;
}
export function apiListReimbursements(): Promise<ApiReimbursementRow[]> {
  return request<ApiReimbursementRow[]>("/api/v1/reimbursements");
}

export interface ReimbursementListFilters {
  status?: "PENDING" | "PAID" | "REJECTED";
}

export interface ReimbursementsPageResult {
  rows: ApiReimbursementRow[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

// Real server-side pagination for the Finance page's Reimbursements tab —
// same shape as apiListLeadsPage, mirroring reimbursements.routes.ts's
// listReimbursementsQuerySchema (page/pageSize/status).
export async function apiListReimbursementsPage(
  page: number,
  pageSize: number,
  filters: ReimbursementListFilters = {}
): Promise<ReimbursementsPageResult> {
  const params = new URLSearchParams();
  params.set("page", String(page));
  params.set("pageSize", String(pageSize));
  if (filters.status) params.set("status", filters.status);
  const { data, meta } = await requestWithMeta<ApiReimbursementRow>(`/api/v1/reimbursements?${params.toString()}`);
  return {
    rows: data,
    page: meta?.page ?? page,
    pageSize: meta?.pageSize ?? pageSize,
    totalCount: meta?.totalCount ?? data.length,
    totalPages: meta?.totalPages ?? 1
  };
}

export interface CreateReimbursementApiInput {
  title: string;
  claimType: string;
  amount: number;
  notes?: string;
}

export function apiCreateReimbursement(input: CreateReimbursementApiInput): Promise<ApiReimbursementRow> {
  return request<ApiReimbursementRow>("/api/v1/reimbursements", { method: "POST", body: JSON.stringify(input) });
}

export function apiApproveReimbursement(claimId: string): Promise<ApiReimbursementRow> {
  return request<ApiReimbursementRow>(`/api/v1/reimbursements/${claimId}/approve`, { method: "PATCH" });
}

export function apiRejectReimbursement(claimId: string): Promise<ApiReimbursementRow> {
  return request<ApiReimbursementRow>(`/api/v1/reimbursements/${claimId}/reject`, { method: "PATCH" });
}

export function apiDeleteReimbursement(claimId: string): Promise<{ deleted: boolean }> {
  return request<{ deleted: boolean }>(`/api/v1/reimbursements/${claimId}`, { method: "DELETE" });
}

// --- Invoices ---
export interface ApiInvoiceRow {
  id: string;
  invoice_number: string | null;
  lead_id: string;
  client_name: string;
  base_amount: string;
  cgst: string;
  sgst: string;
  total_amount: string;
  status: "DRAFT" | "PAID" | "OVERDUE";
  due_date: string;
  developer_name: string | null;
  project_name: string | null;
  unit_no: string | null;
  unit_dimension: string | null;
  brokerage_type: "PERCENTAGE" | "FLAT" | null;
  brokerage_rate: string | null;
  collection_status: "PENDING" | "PARTIALLY_COLLECTED" | "COLLECTED";
  collected_amount: string;
  created_at: string;
}
export function apiListInvoices(): Promise<ApiInvoiceRow[]> {
  return request<ApiInvoiceRow[]>("/api/v1/invoices");
}

export interface InvoicesPageResult {
  rows: ApiInvoiceRow[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

// Real server-side pagination for the Finance page's Billing tab — same
// shape as apiListLeadsPage, mirroring invoices.routes.ts's
// listInvoicesQuerySchema (page/pageSize only — the Billing tab has no
// filter UI to mirror server-side).
export async function apiListInvoicesPage(page: number, pageSize: number): Promise<InvoicesPageResult> {
  const params = new URLSearchParams();
  params.set("page", String(page));
  params.set("pageSize", String(pageSize));
  const { data, meta } = await requestWithMeta<ApiInvoiceRow>(`/api/v1/invoices?${params.toString()}`);
  return {
    rows: data,
    page: meta?.page ?? page,
    pageSize: meta?.pageSize ?? pageSize,
    totalCount: meta?.totalCount ?? data.length,
    totalPages: meta?.totalPages ?? 1
  };
}

export interface CreateInvoiceApiInput {
  leadId: string;
  clientName: string;
  baseAmount: number;
  dueDate?: string;
  developerName?: string;
  projectName?: string;
  unitNo?: string;
  unitDimension?: string;
  brokerageType?: "PERCENTAGE" | "FLAT";
  brokerageRate?: number;
}

export function apiCreateInvoice(input: CreateInvoiceApiInput): Promise<ApiInvoiceRow> {
  return request<ApiInvoiceRow>("/api/v1/invoices", { method: "POST", body: JSON.stringify(input) });
}

export function apiGenerateInvoice(invoiceId: string): Promise<ApiInvoiceRow> {
  return request<ApiInvoiceRow>(`/api/v1/invoices/${invoiceId}/generate`, { method: "PATCH" });
}

export function apiMarkInvoicePaid(invoiceId: string): Promise<ApiInvoiceRow> {
  return request<ApiInvoiceRow>(`/api/v1/invoices/${invoiceId}/mark-paid`, { method: "PATCH" });
}

export function apiDeleteInvoice(invoiceId: string): Promise<{ deleted: boolean }> {
  return request<{ deleted: boolean }>(`/api/v1/invoices/${invoiceId}`, { method: "DELETE" });
}

// --- Notifications ---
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
// Pages through every notification and concatenates the results — same
// bridge pattern as apiListAllLeads, now that GET
// /notifications has real LIMIT/OFFSET pagination (see notifications.routes.ts)
// instead of one unbounded SELECT. notifications is one of the fastest-
// growing, zero-cap tables in this schema (broadcast rows accumulate
// forever for every user). Counts give the bell its unread badge and tab totals
// without downloading any notification rows.
export interface NotificationCounts {
  unreadBySystem: { CRM: number; HRMS: number; FINANCE: number };
  groups: { newLeads: number; reminders: number; activity: number; hrms: number; finance: number };
}

export function apiGetNotificationCounts(): Promise<NotificationCounts> {
  return request<NotificationCounts>("/api/v1/notifications/counts");
}

// Phone push tokens, for notifications while the app is closed or locked.
export function apiRegisterDevice(token: string, platform: "android" | "ios" = "android", deviceName?: string): Promise<{ registered: boolean }> {
  return request<{ registered: boolean }>("/api/v1/devices", { method: "POST", body: JSON.stringify({ token, platform, deviceName }) });
}

export function apiRemoveDevice(token: string): Promise<{ removed: boolean }> {
  return request<{ removed: boolean }>(`/api/v1/devices/${encodeURIComponent(token)}`, { method: "DELETE" });
}

// Admin-only — Settings > Manage Users' per-user registered-device list.
// source: "app" = native push-registered device, "web" = a browser the
// user checked "trust this device" for during password+OTP login.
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

// Real server-side pagination for NotificationBell's dropdown — each of its
// category tabs (New Leads / Reminder Alerts / Activity Alerts / HRMS /
// Finance) fetches its own page instead of slicing AppContext's full,
// bulk-loaded `notifications` array client-side. Mirrors
// notifications.routes.ts's listNotificationsQuerySchema: `system` is a
// single-select (a tab is always scoped to exactly one system), `category`
// is an include multi-select (e.g. ["NEW_LEAD"] for the New Leads tab) and
// `excludeCategory` is the complementary exclude multi-select (the Activity
// Alerts tab's "everything else" catch-all). Omitting all three reproduces
// today's unfiltered list, same as apiListNotifications() above.
export interface NotificationListFilters {
  system?: "CRM" | "HRMS" | "FINANCE" | "ADMIN";
  category?: string[];
  excludeCategory?: string[];
}

export interface NotificationsPageResult {
  rows: ApiNotificationRow[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export async function apiListNotificationsPage(
  page: number,
  pageSize: number,
  filters: NotificationListFilters = {}
): Promise<NotificationsPageResult> {
  const params = new URLSearchParams();
  if (filters.system) params.set("system", filters.system);
  filters.category?.forEach(c => params.append("category", c));
  filters.excludeCategory?.forEach(c => params.append("excludeCategory", c));
  params.set("page", String(page));
  params.set("pageSize", String(pageSize));
  const { data, meta } = await requestWithMeta<ApiNotificationRow>(`/api/v1/notifications?${params.toString()}`);
  return {
    rows: data,
    page: meta?.page ?? page,
    pageSize: meta?.pageSize ?? pageSize,
    totalCount: meta?.totalCount ?? data.length,
    totalPages: meta?.totalPages ?? 1
  };
}

export function apiGetNotification(notificationId: string): Promise<ApiNotificationRow> {
  return request<ApiNotificationRow>(`/api/v1/notifications/${notificationId}`);
}

export function apiMarkNotificationRead(notificationId: string): Promise<{ read: boolean }> {
  return request<{ read: boolean }>(`/api/v1/notifications/${notificationId}/read`, { method: "PATCH" });
}

export function apiSendPresenceHeartbeat(active: boolean, deviceLabel?: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>("/api/v1/presence/heartbeat", { method: "POST", body: JSON.stringify({ active, deviceLabel }) });
}

export interface ApiPresenceRow {
  userId: string;
  name: string;
  role: string;
  status: "active" | "idle" | "offline";
  lastActiveAt: number | null;
}

export function apiGetPresence(): Promise<ApiPresenceRow[]> {
  return request<ApiPresenceRow[]>("/api/v1/presence");
}

export function apiMarkAllNotificationsRead(system?: "CRM" | "HRMS" | "FINANCE" | "ADMIN"): Promise<{ read: boolean }> {
  const query = system ? `?system=${system}` : "";
  return request<{ read: boolean }>(`/api/v1/notifications/read-all${query}`, { method: "PATCH" });
}

// Admin-only: broadcasts one notification to every Admin/Manager/Member,
// landing in their Activity tab live (GET /notifications already treats a
// broadcast row as visible to everyone).
export function apiAnnounceToEveryone(message: string): Promise<{ sent: boolean }> {
  return request<{ sent: boolean }>("/api/v1/notifications/announce", {
    method: "POST",
    body: JSON.stringify({ message })
  });
}

// Deletes only the caller's own notifications (optionally one system) — the drawer's "Clear all".
export function apiClearNotifications(system?: "CRM" | "HRMS" | "FINANCE" | "ADMIN"): Promise<{ deleted: number }> {
  const query = system ? `?system=${system}` : "";
  return request<{ deleted: number }>(`/api/v1/notifications${query}`, { method: "DELETE" });
}

// EventSource can't set an Authorization header, so opening the stream goes
// through a one-time ticket instead of the real access token (see
// notifications.routes.ts / utils/sseTickets.ts) — mint one with a normal
// authenticated request right before opening the EventSource, since a
// ticket is single-use and expires in ~45s (so mint a fresh one on every
// reconnect too, not just the first connect).
export function apiCreateNotificationStreamTicket(): Promise<{ ticket: string }> {
  return request<{ ticket: string }>("/api/v1/notifications/stream-ticket", { method: "POST" });
}

export function buildNotificationStreamUrl(ticket: string, deviceLabel?: string): string {
  const base = `${API_BASE_URL}/api/v1/notifications/stream?ticket=${encodeURIComponent(ticket)}`;
  return deviceLabel ? `${base}&deviceLabel=${encodeURIComponent(deviceLabel)}` : base;
}

// --- Calendar events ---
export interface ApiCalendarEventRow {
  id: string;
  system: "CRM" | "HRMS" | "FINANCE" | "ADMIN";
  event_type: string;
  title: string;
  event_date: string;
  event_time: string | null;
  description: string | null;
  lead_id: string | null;
  created_by_id: string | null;
  created_by_name: string | null;
  amount: string | null;
  attendee_names: string[];
}
export function apiListCalendarEvents(): Promise<ApiCalendarEventRow[]> {
  return request<ApiCalendarEventRow[]>("/api/v1/calendar-events");
}

// Real server-side range fetch for the CRM/Admin calendar pages' own month
// grid — a calendar UI naturally scopes by "the range currently on screen"
// rather than a generic page/pageSize, so dateFrom/dateTo (plain YYYY-MM-DD,
// same convention as leads) is the primary filter here; page/pageSize is
// just the backend's secondary safety cap (see calendar-events.routes.ts).
// AppContext's own bulk apiListCalendarEvents() above is untouched — every
// other consumer (HRMS/Finance calendars, dashboards) keeps reading the full
// array from context.
export interface CalendarEventListFilters {
  dateFrom?: string;
  dateTo?: string;
}

export interface CalendarEventsPageResult {
  rows: ApiCalendarEventRow[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export async function apiListCalendarEventsPage(
  page: number,
  pageSize: number,
  filters: CalendarEventListFilters = {}
): Promise<CalendarEventsPageResult> {
  const params = new URLSearchParams();
  params.set("page", String(page));
  params.set("pageSize", String(pageSize));
  if (filters.dateFrom) params.set("dateFrom", filters.dateFrom);
  if (filters.dateTo) params.set("dateTo", filters.dateTo);
  const { data, meta } = await requestWithMeta<ApiCalendarEventRow>(`/api/v1/calendar-events?${params.toString()}`);
  return {
    rows: data,
    page: meta?.page ?? page,
    pageSize: meta?.pageSize ?? pageSize,
    totalCount: meta?.totalCount ?? data.length,
    totalPages: meta?.totalPages ?? 1
  };
}

export interface CreateCalendarEventApiInput {
  system: "CRM" | "HRMS" | "FINANCE" | "ADMIN";
  eventType: "SITE_VISIT" | "FOLLOWUP" | "BOOKING" | "EOI" | "HOLIDAY" | "ABSENCE" | "ADMIN_EVENT" | "PAYMENT_REMINDER" | "TASK";
  title: string;
  date: string;
  time?: string;
  description?: string;
  leadId?: string;
  amount?: number;
  attendeeUserIds?: string[];
}

export function apiCreateCalendarEvent(input: CreateCalendarEventApiInput): Promise<ApiCalendarEventRow> {
  return request<ApiCalendarEventRow>("/api/v1/calendar-events", { method: "POST", body: JSON.stringify(input) });
}

export function apiDeleteCalendarEvent(eventId: string): Promise<{ deleted: boolean }> {
  return request<{ deleted: boolean }>(`/api/v1/calendar-events/${eventId}`, { method: "DELETE" });
}

// --- Ad spend ---
export interface ApiAdSpendRow {
  id: string;
  platform: "META" | "GOOGLE";
  account_name: string;
  property_id: string | null;
  property_name: string | null;
  spend_date: string;
  spend: string;
  leads_generated: number;
  // BIGINT columns come back as strings; null = not reported (Google rows, older days).
  impressions: string | number | null;
  clicks: string | number | null;
  campaign_status: "ACTIVE" | "INACTIVE" | null;
}
export function apiListAdSpend(): Promise<ApiAdSpendRow[]> {
  return request<ApiAdSpendRow[]>("/api/v1/ad-spend");
}

export interface CampaignLeadStats {
  campaign: string;
  totalLeads: number;
  qualifiedLeads: number;
  unqualifiedLeads: number;
  siteVisit: number;
}
// Backend counterpart to campaignBuilder.ts's buildCampaignsList — just the
// lead-derived numbers, keyed by campaign name, so the Campaigns page no
// longer needs the full bulk-loaded leads array for these. Omit both dates
// for "All Time" (matches the page's own all-time buildCampaignsList call).
export function apiGetCampaignLeadStats(dateFrom?: string, dateTo?: string): Promise<CampaignLeadStats[]> {
  const params = new URLSearchParams();
  if (dateFrom) params.set("dateFrom", dateFrom);
  if (dateTo) params.set("dateTo", dateTo);
  const qs = params.toString();
  const path = `/api/v1/ad-spend/campaign-lead-stats${qs ? `?${qs}` : ""}`;
  return cachedRead(path, [...LEAD_AREAS, "adspend"], () => request<CampaignLeadStats[]>(path));
}

export interface CampaignDailyStat {
  campaign: string;
  day: string;
  spend: number;
  totalLeads: number;
  qualifiedLeads: number;
  siteVisitLeads: number;
  followUpLeads: number;
  callBackLeads: number;
  campaignStatus: "Active" | "Stopped" | null;
}
// Per (campaign, day) spend + lead-category counts + each campaign's
// current Active/Inactive status — backs the Campaigns page's Analytics
// trend chart, Type/Status breakdown card, and Active Campaigns stat card
// + drill-down. Omit both dates for "All Time".
export function apiGetCampaignDailyStats(dateFrom?: string, dateTo?: string): Promise<CampaignDailyStat[]> {
  const params = new URLSearchParams();
  if (dateFrom) params.set("dateFrom", dateFrom);
  if (dateTo) params.set("dateTo", dateTo);
  const qs = params.toString();
  return request<CampaignDailyStat[]>(`/api/v1/ad-spend/campaign-daily-stats${qs ? `?${qs}` : ""}`);
}

export interface CampaignStatusBreakdownRow {
  id: string;
  date: string;
  campaign: string;
  platform: string;
  totalLeads: number;
  newLead: number;
  callBack: number;
  followUps: number;
  siteVisits: number;
  eoi: number;
  booked: number;
  dead: number;
  rnr: number;
  lowBudget: number;
}
export interface CampaignStatusBreakdownResult {
  rows: CampaignStatusBreakdownRow[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}
// Campaigns page's "Status" tab — real server pagination. dateFrom/dateTo
// are REQUIRED here (unlike every other ad-spend endpoint's optional "All
// Time") — ad_spend_records has no retention job and grows forever, so an
// unbounded fetch isn't safe for this one tab. Pick a real range, don't
// pass undefined for either date.
export function apiGetCampaignStatusBreakdown(
  page: number,
  pageSize: number,
  dateFrom: string,
  dateTo: string,
  campaign?: string[]
): Promise<CampaignStatusBreakdownResult> {
  const params = new URLSearchParams();
  params.set("page", String(page));
  params.set("pageSize", String(pageSize));
  params.set("dateFrom", dateFrom);
  params.set("dateTo", dateTo);
  campaign?.forEach(c => params.append("campaign", c));
  return request<CampaignStatusBreakdownResult>(`/api/v1/ad-spend/campaign-status-breakdown?${params.toString()}`);
}

export interface AdLevelLeadStat {
  adId: string;
  qualifiedLeads: number;
  syncedLeads: number;
}
// Per-ad (Meta only) qualified/synced lead counts for Campaign Deep Dive —
// deliberately all-time, no date params, same as the page's existing
// behavior for this number. A missing ad id here means zero, same
// sparse-lookup convention as every other per-X endpoint this session.
export function apiGetAdLevelLeadStats(): Promise<AdLevelLeadStat[]> {
  return request<AdLevelLeadStat[]>("/api/v1/ad-spend/ad-level-lead-stats");
}

export interface MarketingReportStats {
  overall: { buyerCount: number; nonBuyerCount: number; convertedCount: number; totalCount: number; bookingValue: number; bookingCount: number };
  byCampaign: { campaign: string; buyerCount: number; nonBuyerCount: number; bookingValue: number }[];
  byProperty: { property: string; leadsCount: number; bookingValue: number; bookingCount: number }[];
}
// Backs MarketingReports.tsx's Overall summary cards (Lead Quality, Visit
// Conversion, Booking ROI) and the lead-derived half of its By Ad Account/
// Property-wise tables — spend/CPL/platform stay client-side from the
// already-fetched adSpendRecords, same split campaign-lead-stats uses.
// Reports → Marketing tab: KPI cards + Project-wise Lead Report under one
// set of filters (see ad-spend.routes.ts /marketing-project-stats).
export type MarketingSource = "META" | "GOOGLE" | "DATA";
export interface MarketingProjectFilters {
  dateFrom?: string;
  dateTo?: string;
  campaign?: string[];
  propertyId?: string[];
  /** Also include leads/spend with no property ("Not set"). */
  noProperty?: boolean;
  assignedAgentId?: string[];
  source?: MarketingSource[];
}
export interface MarketingProjectRow {
  propertyId: string | null;
  propertyName: string | null;
  spend: number;
  totalLeads: number;
  qualified: number;
  followUps: number;
  /** Dead Lead + RNR + Not Interested (same as the Campaigns page). */
  unqualified: number;
  rnr: number;
  lowBudget: number;
  otherRequirement: number;
}
export interface MarketingSiteVisitRow {
  propertyId: string | null;
  propertyName: string | null;
  /** Site-visit appointments in range (upcoming + completed + missed). */
  totalSiteVisits: number;
  /** Leads with at least one site visit booked. */
  leadsScheduled: number;
  /** Appointments still upcoming. */
  svScheduled: number;
  /** Leads in status Site Visit Done. */
  leadsCompleted: number;
  /** Leads with at least one missed site visit. */
  leadsMissed: number;
  /** Missed appointments. */
  svMissed: number;
  /** Leads in status Booked. */
  booked: number;
  qualified: number;
  /** Dead + RNR + Not Interested (same as the Campaigns page). */
  unqualified: number;
  /** Leads in Site Visit Scheduled/Done — numerator of Q2SV %. */
  siteVisitLeads: number;
}
export interface MarketingProjectStats {
  kpis: { activeCampaigns: number; totalLeads: number; qualified: number; rnr: number; followUps: number; callBacks: number; siteVisits: number };
  /** The campaigns behind the Active Campaigns card, highest spend first. */
  activeCampaignList: { name: string; platform: string; spend: number }[];
  byProject: MarketingProjectRow[];
  siteVisitsByProject: MarketingSiteVisitRow[];
}

export function apiGetMarketingProjectStats(filters: MarketingProjectFilters): Promise<MarketingProjectStats> {
  const params = new URLSearchParams();
  if (filters.dateFrom) params.set("dateFrom", filters.dateFrom);
  if (filters.dateTo) params.set("dateTo", filters.dateTo);
  filters.campaign?.forEach(c => params.append("campaign", c));
  filters.propertyId?.forEach(id => params.append("propertyId", id));
  if (filters.noProperty) params.set("noProperty", "true");
  filters.assignedAgentId?.forEach(id => params.append("assignedAgentId", id));
  filters.source?.forEach(s => params.append("source", s));
  const qs = params.toString();
  return request<MarketingProjectStats>(`/api/v1/ad-spend/marketing-project-stats${qs ? `?${qs}` : ""}`);
}

export function apiGetMarketingReportStats(dateFrom?: string, dateTo?: string): Promise<MarketingReportStats> {
  const params = new URLSearchParams();
  if (dateFrom) params.set("dateFrom", dateFrom);
  if (dateTo) params.set("dateTo", dateTo);
  const qs = params.toString();
  return request<MarketingReportStats>(`/api/v1/ad-spend/marketing-report-stats${qs ? `?${qs}` : ""}`);
}

// Real per-ad, per-day spend/leads with each row's real ad set/ad/creative
// name attached — un-aggregated (one row per ad per day), same grain as
// ApiAdSpendRow, for Campaign Deep Dive's Ad Set Name/Ad creative Name
// columns and a real per-ad-set/ad-creative CPL breakdown. Combines Meta
// and Google rows under one shape (platform-tagged) — creative_name is a
// real Meta-only field (Meta always has a distinct creative object);
// ad_type is a real Google-only field (Google's honest fallback label when
// ad.name is unset, common for Responsive Search Ads) — never both on the
// same row, never invented for the platform that doesn't have one.
export interface ApiAdLevelSpendRow {
  platform: "META" | "GOOGLE";
  ad_id: string;
  ad_name: string | null;
  creative_name?: string | null;
  ad_type?: string | null;
  ad_set_name: string;
  campaign_id: string;
  campaign_name: string;
  campaign_status: "ACTIVE" | "INACTIVE";
  spend_date: string;
  spend: string;
  leads_generated: number;
}
export function apiListAdLevelSpend(): Promise<ApiAdLevelSpendRow[]> {
  return request<ApiAdLevelSpendRow[]>("/api/v1/ad-spend/ad-level");
}

// Wakes both platforms' ad-level sync jobs early instead of waiting for
// their regular interval (Campaign Deep Dive's Sync button) — ADMIN only.
// Starts the same real Meta/Google sync already running on a timer; does
// not bypass either platform's own rate limits, so a run can still take a
// while to land. { started: false } for a platform means the request
// itself didn't fail — either a sync was already in progress, or the
// backend's own cooldown (10 min since the last completed cycle — see
// Taskezy-Server/src/jobs/metaAdSpendSync.ts) is bounding how often even
// several admins clicking this throughout the day can start a fresh cycle.
export interface ApiAdSpendSyncTriggerResult {
  meta: { started: boolean; reason?: "in-progress" | "cooldown" };
  google: { started: boolean; reason?: "in-progress" | "cooldown" };
}
export function apiTriggerAdSpendSync(): Promise<ApiAdSpendSyncTriggerResult> {
  return request<ApiAdSpendSyncTriggerResult>("/api/v1/ad-spend/sync", { method: "POST" });
}

// --- Meta (Facebook/Instagram) Lead Ads connection — ADMIN only ---
export interface ApiMetaConnection {
  id: string;
  page_id: string;
  page_name: string;
  ad_account_id: string | null;
  status: "ACTIVE" | "DISCONNECTED";
  connected_by: string;
  created_at: string;
  /** Last time a Sync or Connect confirmed this Page; null = not synced yet. */
  last_synced_at: string | null;
}

export function apiListMetaConnections(): Promise<ApiMetaConnection[]> {
  return request<ApiMetaConnection[]>("/api/v1/meta/connections");
}

/** connected = working; connection_lost = Meta no longer accepts it; ready = a saved login manages it but it isn't connected; disconnected = an admin turned it off. */
export type ApiMetaPageState = "connected" | "connection_lost" | "ready" | "disconnected";

export interface ApiMetaPageStatus {
  pageId: string;
  name: string;
  state: ApiMetaPageState;
  /** Facebook people (saved logins) who manage this Page; empty = none can see it. */
  managedBy: string[];
  /** A saved login manages it, so Sync / Connect / Reconnect can act on it. */
  canSync: boolean;
}

export interface ApiMetaPageStatuses {
  pages: ApiMetaPageStatus[];
  lastSyncedAt: string | null;
  loginErrors: number;
}

export interface ApiMetaSyncResult {
  connected: string[];
  failed: string[];
  adAccountsAdded: number;
  /** Saved Facebook logins that couldn't be read (e.g. expired). */
  loginErrors: number;
}

// Both ask Meta about every Page, so they get longer than the usual 25s.
const META_PAGE_SYNC_TIMEOUT_MS = 120_000;

/** Every Page's state, checked live with Meta (takes a few seconds). Admin only. */
export function apiGetMetaPageStatuses(): Promise<ApiMetaPageStatuses> {
  return request<ApiMetaPageStatuses>("/api/v1/meta/pages", { timeoutMs: META_PAGE_SYNC_TIMEOUT_MS });
}

/** No pageIds = Sync now (all missing Pages + new ad accounts); with pageIds = connect/reconnect just those. Admin only. */
export function apiSyncMetaPages(pageIds?: string[]): Promise<ApiMetaSyncResult> {
  return request<ApiMetaSyncResult>("/api/v1/meta/pages/sync", {
    method: "POST",
    body: JSON.stringify(pageIds ? { pageIds } : {}),
    timeoutMs: META_PAGE_SYNC_TIMEOUT_MS
  });
}

// Returns the Meta OAuth dialog URL — the caller navigates the browser there
// itself (window.location.href), since a plain page navigation can't carry
// this request's Authorization header.
export function apiGetMetaConnectUrl(): Promise<{ url: string }> {
  return request<{ url: string }>("/api/v1/meta/connect");
}

export function apiDisconnectMeta(connectionId: string): Promise<{ disconnected: boolean }> {
  return request<{ disconnected: boolean }>(`/api/v1/meta/connections/${connectionId}`, { method: "DELETE" });
}

// --- Google Ads — one server-level credential (Manager/MCC account), no
// per-user OAuth to trigger from the UI; this just surfaces what the sync
// job has auto-discovered under the MCC (see jobs/googleAdsSpendSync.ts).
export interface ApiGoogleAdsAccount {
  id: string;
  name: string;
  status: "ACTIVE" | "DISCONNECTED";
  created_at: string;
}

export function apiListGoogleAdsAccounts(): Promise<ApiGoogleAdsAccount[]> {
  return request<ApiGoogleAdsAccount[]>("/api/v1/google-ads/accounts");
}

// --- Tenant Settings (HRMS geofence/half-day threshold, Finance GST rate/invoice due window) ---
export interface ApiTenantSettings {
  office_lat: string;
  office_lng: string;
  geofence_radius_meters: number;
  half_day_threshold_hours: string;
  gst_rate: string;
  invoice_due_days: number;
  eod_report_time: string;
}

export function apiGetTenantSettings(): Promise<ApiTenantSettings> {
  return request<ApiTenantSettings>("/api/v1/tenant-settings");
}

export interface UpdateTenantSettingsInput {
  officeLat?: number;
  officeLng?: number;
  geofenceRadiusMeters?: number;
  halfDayThresholdHours?: number;
  gstRate?: number;
  invoiceDueDays?: number;
  eodReportTime?: string;
}

export function apiUpdateTenantSettings(input: UpdateTenantSettingsInput): Promise<ApiTenantSettings> {
  return request<ApiTenantSettings>("/api/v1/tenant-settings", { method: "PATCH", body: JSON.stringify(input) });
}

// A Manager's own override for their team's End of Day report time (Sales
// Agent Reports tab) — null clears it, reverting to the tenant default.
export function apiUpdateMyEodReportTime(eodReportTime: string | null): Promise<{ updated: boolean }> {
  return request<{ updated: boolean }>("/api/v1/users/me/eod-report-time", {
    method: "PATCH",
    body: JSON.stringify({ eodReportTime })
  });
}

// --- Timesheets (HRMS punch in/out + regularization) ---
export interface ApiTimesheetRow {
  id: string;
  user_id: string;
  user_name: string;
  work_date: string;
  punch_in: string;
  punch_out: string | null;
  punch_in_lat: string | null;
  punch_in_lng: string | null;
  duration_hours: string | null;
  status: "FULL_DAY" | "HALF_DAY" | "REGULARIZATION_PENDING" | "REGULARIZED";
  regularization_id: string | null;
  requested_in: string | null;
  requested_out: string | null;
  reason: string | null;
  submitted_at: string | null;
}

// Server caps pageSize at 500 (see timesheets.schema.ts) — a real safety
// limit, not something to raise just to fetch everything in one request.
const MAX_TIMESHEET_PAGE_SIZE = 500;

// Pages through every timesheet row (every employee's, for ADMIN/FINANCE —
// same role-based scoping the endpoint always enforced) and concatenates the
// results — same "fetch everything" bridge as apiListAllLeads/
// apiListAttendance, kept for AppContext's bulk load (other features, e.g.
// home/page.tsx's presentTodayCount/pendingRegularizations, read the full
// timesheets array from context). The HRMS page's own detailed tables use
// apiListTimesheetsPage below instead, which fetches exactly one page at a
// time.
export async function apiListTimesheets(): Promise<ApiTimesheetRow[]> {
  const all: ApiTimesheetRow[] = [];
  let page = 1;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const { data, meta } = await requestWithMeta<ApiTimesheetRow>(`/api/v1/timesheets?page=${page}&pageSize=${MAX_TIMESHEET_PAGE_SIZE}`);
    all.push(...data);
    if (!meta || page >= meta.totalPages) break;
    page += 1;
  }
  return all;
}

// Real server-side pagination for the HRMS timesheets tables — mirrors
// apiListLeadsPage. Used for both the admin "everyone's timesheets"
// regularization queue and the personal "my timesheet history" table; pass
// userId to scope to one employee (required for the personal view so a
// non-admin never pulls every employee's punch history — including GPS
// coordinates — just to show their own page; ADMIN/FINANCE may omit it to
// see everyone, which is also hard-enforced server-side).
export interface TimesheetsPageResult {
  rows: ApiTimesheetRow[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export async function apiListTimesheetsPage(page: number, pageSize: number, userId?: string): Promise<TimesheetsPageResult> {
  const params = new URLSearchParams();
  params.set("page", String(page));
  params.set("pageSize", String(pageSize));
  if (userId) params.set("userId", userId);
  const { data, meta } = await requestWithMeta<ApiTimesheetRow>(`/api/v1/timesheets?${params.toString()}`);
  return {
    rows: data,
    page: meta?.page ?? page,
    pageSize: meta?.pageSize ?? pageSize,
    totalCount: meta?.totalCount ?? data.length,
    totalPages: meta?.totalPages ?? 1
  };
}

export function apiPunchIn(lat: number, lng: number): Promise<ApiTimesheetRow> {
  return request<ApiTimesheetRow>("/api/v1/timesheets/punch-in", { method: "POST", body: JSON.stringify({ lat, lng }) });
}

export function apiPunchOut(): Promise<ApiTimesheetRow> {
  return request<ApiTimesheetRow>("/api/v1/timesheets/punch-out", { method: "PATCH" });
}

export function apiSubmitRegularization(
  timesheetId: string,
  requestedIn: string,
  requestedOut: string,
  reason: string
): Promise<ApiTimesheetRow> {
  return request<ApiTimesheetRow>(`/api/v1/timesheets/${timesheetId}/regularize`, {
    method: "POST",
    body: JSON.stringify({ requestedIn, requestedOut, reason })
  });
}

export function apiApproveRegularization(timesheetId: string): Promise<ApiTimesheetRow> {
  return request<ApiTimesheetRow>(`/api/v1/timesheets/${timesheetId}/regularize/approve`, { method: "PATCH" });
}

export function apiRejectRegularization(timesheetId: string): Promise<ApiTimesheetRow> {
  return request<ApiTimesheetRow>(`/api/v1/timesheets/${timesheetId}/regularize/reject`, { method: "PATCH" });
}

// Call Log — device call history synced from each sales agent's native
// Android call log (see lib/callLogSync.ts, the only caller of the sync
// endpoint). Role-scoped server-side already (Admin: everyone; Manager:
// self+team; Member: self only), so the frontend just displays what comes
// back — see call-log/page.tsx.
export interface ApiCallLogEntry {
  phoneNumber: string;
  callType: string;
  callDate: string;
  durationSeconds: number;
}

export function apiSyncCallLog(entries: ApiCallLogEntry[]): Promise<{ received: number; inserted: number }> {
  return request<{ received: number; inserted: number }>("/api/v1/call-log/sync", {
    method: "POST",
    body: JSON.stringify({ entries })
  });
}

export interface ApiCallLogRow {
  id: string;
  userId: string;
  userName: string;
  phoneNumber: string;
  leadId: string | null;
  leadName: string | null;
  callType: string;
  callDate: string;
  durationSeconds: number;
}

// Mirrors apiListLeadsPage/apiListTimesheetsPage's shape.
export interface CallLogPageResult {
  rows: ApiCallLogRow[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export async function apiListCallLogPage(
  page: number,
  pageSize: number,
  filters: { dateFrom?: string; dateTo?: string; sortDir?: "asc" | "desc"; userId?: string[] } = {}
): Promise<CallLogPageResult> {
  const params = new URLSearchParams();
  params.set("page", String(page));
  params.set("pageSize", String(pageSize));
  if (filters.dateFrom) params.set("dateFrom", filters.dateFrom);
  if (filters.dateTo) params.set("dateTo", filters.dateTo);
  if (filters.sortDir) params.set("sortDir", filters.sortDir);
  filters.userId?.forEach(id => params.append("userId", id));
  const { data, meta } = await requestWithMeta<ApiCallLogRow>(`/api/v1/call-log?${params.toString()}`);
  return {
    rows: data,
    page: meta?.page ?? page,
    pageSize: meta?.pageSize ?? pageSize,
    totalCount: meta?.totalCount ?? data.length,
    totalPages: meta?.totalPages ?? 1
  };
}

// --- Reports → Team Reports (Taskezy-Server reports/teamReport.routes.ts) ---
export type TeamReportMode = "LEADS" | "DATA_CALLING";

export interface TeamReportFilters {
  mode: TeamReportMode;
  dateFrom?: string;
  dateTo?: string;
  campaign?: string[];
  propertyId?: string[];
  noProperty?: boolean;
  assignedAgentId?: string[];
  /** Leads mode. */
  source?: MarketingSource[];
  /** Data Calling mode. */
  subSource?: string[];
}

export interface TeamReportCounts {
  totalLeads: number;
  /** Leads with a salesperson. */
  assigned: number;
  qualified: number;
  /** Data Calling: Connected calls marked Unqualified. */
  notQualified: number;
  /** Data Calling: leads with a call outcome. */
  callsMade: number;
  connected: number;
  siteVisits: number;
  rnr: number;
  followUps: number;
  callBacks: number;
  missedTasks: number;
}

export interface TeamReportSalespersonRow extends TeamReportCounts {
  agentId: string;
  name: string;
}

export interface TeamSiteVisitLead {
  leadId: string;
  name: string;
  phone: string;
  status: string;
  salespersonId: string | null;
  salesperson: string | null;
  propertyName: string | null;
  /** Admins and Managers only. */
  missedTaskCount?: number;
  scheduledAt: string;
  rescheduledAt: string | null;
  rescheduleReason: string | null;
  rescheduleCount: number;
  siteVisitCount: number;
  missedCount: number;
  /** Visits inside the report's date range that were missed / are still upcoming. */
  rangeMissedCount: number;
  rangeUpcomingCount: number;
  /** Every missed task for the lead (calls included). */
  allMissedCount: number;
  nextCallAt: string | null;
  doneAt: string | null;
  done: boolean;
}

export interface TeamReport {
  kpis: TeamReportCounts;
  salespeople: TeamReportSalespersonRow[];
  siteVisits: {
    kpis: { qualified: number; leads: number; scheduled: number; done: number; missedLeads: number; missedTasks: number; avgReschedules: number };
    leads: TeamSiteVisitLead[];
  };
  subSources: string[];
}

export interface TeamMissedTaskRow {
  id: string;
  lead_id: string;
  lead_name: string;
  phone: string | null;
  scheduled_at: string;
  status: string;
  call_type: "CALLBACK" | "MEETING" | "SITE_VISIT";
  assigned_to_name: string | null;
  lead_status: string;
  next_call_at: string | null;
  missed_task_count?: number;
  email: string | null;
  notes: string | null;
  assigned_agent_id: string | null;
  lead_agent_name: string | null;
  property_name: string | null;
}

export interface TeamDataCallingLeadRow {
  lead_id: string;
  lead_name: string;
  phone: string | null;
  sub_source: string | null;
  call_status: string | null;
  call_sub_status: string | null;
  status_code: string;
  assigned_to_name: string | null;
  missed_task_count?: number;
  last_called_at: string | null;
  next_call_at: string | null;
}

function teamReportParams(filters: TeamReportFilters): URLSearchParams {
  const params = new URLSearchParams();
  params.set("mode", filters.mode);
  if (filters.dateFrom) params.set("dateFrom", filters.dateFrom);
  if (filters.dateTo) params.set("dateTo", filters.dateTo);
  filters.campaign?.forEach(c => params.append("campaign", c));
  filters.propertyId?.forEach(id => params.append("propertyId", id));
  if (filters.noProperty) params.set("noProperty", "true");
  filters.assignedAgentId?.forEach(id => params.append("assignedAgentId", id));
  filters.source?.forEach(s => params.append("source", s));
  filters.subSource?.forEach(s => params.append("subSource", s));
  return params;
}

/** The Data Calling page's 8 cards, counted on the server (reports/data-calling/summary). */
export interface DataCallingSummary {
  totalAssigned: number;
  callsMade: number;
  qualifiedLeads: number;
  callBack: number;
  rnr: number;
  notReachable: number;
  unqualified: number;
  notQualified: number;
}

/** dateFrom/dateTo: the cards' Date Range (lib/datePresets.ts presetBounds); none = All Time. */
export function apiGetDataCallingSummary(bounds: { dateFrom?: string; dateTo?: string }): Promise<DataCallingSummary> {
  const params = new URLSearchParams();
  if (bounds.dateFrom) params.set("dateFrom", bounds.dateFrom);
  if (bounds.dateTo) params.set("dateTo", bounds.dateTo);
  const search = params.toString();
  const path = `/api/v1/reports/data-calling/summary${search ? `?${search}` : ""}`;
  return cachedRead(path, LEAD_AREAS, () => request<DataCallingSummary>(path));
}

/** Data Calling Analytics' scope: the calendar range and the Sub-Source pick ([] = all). */
export interface DataCallingAnalyticsScope {
  dateFrom?: string;
  dateTo?: string;
  subSources: string[];
}

/** One Salesperson / Source Performance row. */
export interface DataCallingPerformanceRow {
  name: string;
  totalLeads: number;
  callsMade: number;
  uniqueCallsMade: number;
  connected: number;
  qualifiedLeads: number;
  unqualifiedLeads: number;
  rnr: number;
  siteVisits: number;
  qualificationRate: string;
}

export type DataCallingChartMetric = "Qualified" | "RNR" | "Calls Made" | "Total Leads" | "Not Qualified";

/** Everything the Data Calling Analytics tab shows, counted on the server (reports/data-calling/analytics). */
export interface DataCallingAnalytics {
  summary: DataCallingSummary;
  salespersonRows: DataCallingPerformanceRow[];
  sourceRows: DataCallingPerformanceRow[];
  /** Each sub-source's rows by salesperson (Source Performance's + rows). */
  subSourceRows: Record<string, DataCallingPerformanceRow[]>;
  chart: { day: string; values: Record<DataCallingChartMetric, number> }[];
  /** Every sub-source, for the Sub-Source filter. */
  sources: string[];
}

const analyticsScopeParams = (scope: DataCallingAnalyticsScope): URLSearchParams => {
  const params = new URLSearchParams();
  if (scope.dateFrom) params.set("dateFrom", scope.dateFrom);
  if (scope.dateTo) params.set("dateTo", scope.dateTo);
  scope.subSources.forEach(s => params.append("subSource", s));
  return params;
};

/** `chartFrom`..`chartTo`: the chart's days (at most 31). */
export function apiGetDataCallingAnalytics(scope: DataCallingAnalyticsScope, chartFrom: string, chartTo: string): Promise<DataCallingAnalytics> {
  const params = analyticsScopeParams(scope);
  params.set("chartFrom", chartFrom);
  params.set("chartTo", chartTo);
  const path = `/api/v1/reports/data-calling/analytics?${params.toString()}`;
  return cachedRead(path, LEAD_AREAS, () => request<DataCallingAnalytics>(path));
}

/** Which Analytics number's leads: a card, or a Performance-table number (`agent`: a sub-source row's salesperson). */
export type DataCallingAnalyticsPick =
  | { card: string }
  | { by: "salesperson" | "source"; name: string; metric: string; agent?: string };

/** A lead behind an Analytics number, as that salesperson had it (their own result after a reassignment). */
export interface DataCallingAnalyticsLeadRow {
  id: string;
  name: string;
  phone: string;
  callStatus: string | null;
  callSubStatus: string | null;
  callStatusAt: string | null;
  callResult: string;
  statusCode: string;
  assignedAgent: string | null;
  assignedAgentId: string | null;
  deleted: boolean;
}

export interface DataCallingAnalyticsLeadPage {
  rows: DataCallingAnalyticsLeadRow[];
  totalCount: number;
  page: number;
  /** The Call Results in the whole list (the Call Result filter's choices). */
  callResultOptions: string[];
}

export function apiListDataCallingAnalyticsLeads(
  scope: DataCallingAnalyticsScope,
  pick: DataCallingAnalyticsPick,
  list: { search: string; callResults: string[]; page: number; pageSize: number }
): Promise<DataCallingAnalyticsLeadPage> {
  const params = analyticsScopeParams(scope);
  if ("card" in pick) params.set("card", pick.card);
  else {
    params.set("by", pick.by);
    params.set("name", pick.name);
    params.set("metric", pick.metric);
    if (pick.agent !== undefined) params.set("agent", pick.agent);
  }
  if (list.search) params.set("search", list.search);
  list.callResults.forEach(r => params.append("callResult", r));
  params.set("page", String(list.page));
  params.set("pageSize", String(list.pageSize));
  const path = `/api/v1/reports/data-calling/analytics/leads?${params.toString()}`;
  return cachedRead(path, LEAD_AREAS, () => request<DataCallingAnalyticsLeadPage>(path));
}

export function apiGetTeamReport(filters: TeamReportFilters): Promise<TeamReport> {
  return request<TeamReport>(`/api/v1/reports/team?${teamReportParams(filters)}`);
}

export async function apiListTeamMissedTasks(
  filters: TeamReportFilters,
  page: number,
  pageSize: number,
  extra: { search?: string; leadStatus?: string[] } = {}
): Promise<{ rows: TeamMissedTaskRow[]; totalCount: number }> {
  const params = teamReportParams(filters);
  if (extra.search) params.set("search", extra.search);
  extra.leadStatus?.forEach(s => params.append("leadStatus", s));
  params.set("page", String(page));
  params.set("pageSize", String(pageSize));
  const { data, meta } = await requestWithMeta<TeamMissedTaskRow>(`/api/v1/reports/team/missed-tasks?${params}`);
  return { rows: data, totalCount: meta?.totalCount ?? data.length };
}

export async function apiListTeamDataCallingLeads(filters: TeamReportFilters, page: number, pageSize: number): Promise<{ rows: TeamDataCallingLeadRow[]; totalCount: number }> {
  const params = teamReportParams(filters);
  params.set("page", String(page));
  params.set("pageSize", String(pageSize));
  const { data, meta } = await requestWithMeta<TeamDataCallingLeadRow>(`/api/v1/reports/team/data-calling-leads?${params}`);
  return { rows: data, totalCount: meta?.totalCount ?? data.length };
}

// --- Reports page download footprint (Taskezy-Server reports/reportExports.routes.ts) ---
export type ReportExportFilters = Record<string, string | number | boolean | string[] | null>;

export function apiRecordReportExport(input: { report: string; fileName?: string; rowCount?: number; filters?: ReportExportFilters }): Promise<{ recorded: boolean }> {
  return request<{ recorded: boolean }>("/api/v1/reports/exports", { method: "POST", body: JSON.stringify(input) });
}

export interface ReportExportRow {
  id: string;
  user_id: string | null;
  user_name: string;
  role: string | null;
  report: string;
  file_name: string | null;
  row_count: number | null;
  filters: ReportExportFilters;
  created_at: string;
}

export async function apiListReportExports(
  page: number,
  pageSize: number,
  filters: { userId?: string[]; report?: string[]; dateFrom?: string; dateTo?: string } = {}
): Promise<{ rows: ReportExportRow[]; totalCount: number }> {
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  filters.userId?.forEach(id => params.append("userId", id));
  filters.report?.forEach(r => params.append("report", r));
  if (filters.dateFrom) params.set("dateFrom", filters.dateFrom);
  if (filters.dateTo) params.set("dateTo", filters.dateTo);
  const { data, meta } = await requestWithMeta<ReportExportRow>(`/api/v1/reports/exports?${params}`);
  return { rows: data, totalCount: meta?.totalCount ?? data.length };
}

export function apiListReportExportNames(): Promise<string[]> {
  return request<string[]>("/api/v1/reports/exports/reports");
}

// --- Finance → Sales Tracker (Taskezy-Server/src/modules/sales-tracker) ---
// Numbers from Postgres NUMERIC columns arrive as strings; callers Number() them.

// BASIC / NRI / AOP, or a brokerage type added in the tracker (its own label).
export type StBrokerageType = string;
// Pending → Invoice Raised → (GST Pending) → Completed, or Rejected before Completed.
export type StPaymentStatus = "PENDING" | "INVOICE_RAISED" | "GST_PENDING" | "COMPLETED" | "REJECTED";
export type StBrokerageStatus = "PENDING" | "IN_PROGRESS" | "CLOSED";

export interface StFilters {
  search?: string;
  propertyId?: string[];
  salespersonId?: string[];
  brokerageType?: string[];
  status?: string[];
  /** Overview filter: bookings with a payment in these statuses. */
  paymentStatus?: string[];
  from?: string;
  to?: string;
  month?: string; // YYYY-MM
}

export interface StSummary {
  totalBookings: number;
  totalBrokerage: number;
  received: number;
  outstanding: number;
  invoiceRaised: number;
  gstPending: number;
}

export interface StBookingBrokerage {
  brokerageId: string;
  type: StBrokerageType;
  percentage: number;
  value: number;
  status: StBrokerageStatus;
  allocated: number;
  allocatedPercentage: number;
  received: number;
  invoiced: number;
  paymentCount: number;
}

/** One status for the whole booking (its "Payment Status"). */
export type StBookingStage = "PENDING" | "IN_PROGRESS" | "CLOSED" | "CANCELLED";

export interface StBooking {
  booking_id: string;
  lead_id: string | null;
  property_id: string | null;
  property_name: string;
  employee_id: string | null;
  salesperson_name: string;
  /** Optional second salesperson the booking is shared with. */
  shared_with_employee_id: string | null;
  shared_with_name: string | null;
  lead_name: string;
  lead_phone_number: string;
  brokerage_type: StBrokerageType[];
  unit_number: string;
  bhk_type: string;
  agreement_value: string;
  property_area: string | null;
  source: string | null;
  lead_email: string | null;
  stage: StBookingStage;
  cashback: boolean;
  cashback_amount: string | null;
  payment_status: "ACTIVE" | "CLOSED";
  booking_month: string;
  booking_date: string;
  is_cancelled: boolean;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
  brokerages: StBookingBrokerage[];
  total_brokerage: string;
  received: string;
  invoiced: string;
}

export interface StPayment {
  payment_id: string;
  brokerage_id: string;
  brokerage_type: StBrokerageType;
  brokerage_percentage: string;
  brokerage_value: string;
  payment_status: StPaymentStatus;
  invoice_number: string;
  invoice_raised_date: string | null;
  payment_received_date: string | null;
  created_at: string;
  /** Tax on the brokerage amount — IGST 18%, or CGST 9% + SGST 9%; null = no tax. */
  tax_type: StTaxType | null;
  igst_amount: string;
  cgst_amount: string;
  sgst_amount: string;
  /** Brokerage amount + tax. */
  total_amount: string;
  rejected_at: string | null;
}

export type StTaxType = "IGST" | "CGST_SGST";

export interface StBookingDetail extends StBooking {
  payments: StPayment[];
}

export interface StBrokerageRow {
  brokerage_id: string;
  booking_id: string;
  brokerage_type: StBrokerageType;
  broker_percentage: string;
  value: string;
  status: StBrokerageStatus;
  created_date: string;
  updated_at: string;
  lead_name: string;
  lead_phone_number: string;
  property_name: string;
  unit_number: string;
  salesperson_name: string;
  agreement_value: string;
  booking_date: string;
  allocated: string;
  allocated_percentage: string;
  received: string;
  invoiced: string;
  payment_count: string;
}

export interface StPaymentRow extends StPayment {
  broker_percentage: string;
  brokerage_total: string;
  booking_id: string;
  lead_name: string;
  lead_phone_number: string;
  property_name: string;
  unit_number: string;
  salesperson_name: string;
  booking_date: string;
}

export interface StBookedLead {
  id: string;
  name: string;
  phone: string;
  property_id: string | null;
  property_name: string | null;
  assigned_agent_id: string | null;
  /** Booking Approval: who asked for it (the lead's agent), the lead's notes, when it was marked Booked. */
  agent_name: string | null;
  notes: string | null;
  booked_at: string;
  has_booking: boolean;
  /** Booking Approval decision — only APPROVED leads can be picked in Create Booking. */
  approval: "PENDING" | "APPROVED" | "REJECTED";
  decided_at: string | null;
  decided_by_name: string | null;
}

export interface StBookingInput {
  leadId: string;
  propertyId: string;
  salespersonId: string;
  sharedWithId: string | null;
  bhkType: string;
  unitNumber: string;
  agreementValue: number;
  brokerageType: StBrokerageType[];
  cashback: boolean;
  cashbackAmount: number | null;
  bookingDate: string;
  propertyArea: number | null;
  source: string | null;
}

export interface StOverdueRow {
  payment_id: string;
  brokerage_type: StBrokerageType;
  brokerage_value: string;
  invoice_number: string;
  invoice_raised_date: string;
  days_delayed: number;
  brokerage_total: string;
  booking_id: string;
  lead_name: string;
  property_name: string;
  agreement_value: string;
}

function stQuery(filters: StFilters, extra: Record<string, string | number | undefined> = {}): string {
  const params = new URLSearchParams();
  Object.entries({ ...filters, ...extra }).forEach(([k, v]) => {
    if (v === undefined || v === "" || (Array.isArray(v) && v.length === 0)) return;
    params.set(k, Array.isArray(v) ? v.join(",") : String(v));
  });
  return params.toString();
}

async function stList<T>(path: string, filters: StFilters, page: number, pageSize: number, extra: Record<string, string | undefined> = {}) {
  const { data, meta } = await requestWithMeta<T>(`/api/v1/sales-tracker/${path}?${stQuery(filters, { page, pageSize, ...extra })}`);
  return { rows: data, totalCount: meta?.totalCount ?? data.length };
}

export interface StLookups {
  properties: { id: string; name: string }[];
  users: { id: string; name: string }[];
  /** 1–4 BHK / Villa / Plot plus any added in the tracker. */
  propertyTypes: string[];
  /** Basic / NRI / AOP plus any added in the tracker. */
  brokerageTypes: { value: StBrokerageType; label: string }[];
}
export const apiStLookups = () => request<StLookups>("/api/v1/sales-tracker/lookups");
/** Saves a property type or brokerage type typed in by hand; returns the refreshed lookups. */
export const apiStAddOption = (kind: "PROPERTY_TYPE" | "BROKERAGE_TYPE", value: string) =>
  request<StLookups>("/api/v1/sales-tracker/options", { method: "POST", body: JSON.stringify({ kind, value }) });
export const apiStBookedLeads = () => request<StBookedLead[]>("/api/v1/sales-tracker/leads");
/** Booking Approval: approve (→ pickable in Create Booking) or reject a Booked lead. */
export const apiStDecideBooking = (leadId: string, decision: "approve" | "reject") =>
  request<{ decision: string }>(`/api/v1/sales-tracker/leads/${leadId}/${decision}`, { method: "POST" });
export const apiStSummary = (filters: StFilters) => request<StSummary>(`/api/v1/sales-tracker/summary?${stQuery(filters)}`);

export const apiStListBookings = (filters: StFilters, page: number, pageSize: number) =>
  stList<StBooking>("bookings", filters, page, pageSize);
export const apiStGetBooking = (id: string) => request<StBookingDetail>(`/api/v1/sales-tracker/bookings/${id}`);
export const apiStCreateBooking = (input: StBookingInput) =>
  request<StBookingDetail>("/api/v1/sales-tracker/bookings", { method: "POST", body: JSON.stringify(input) });
export const apiStUpdateBooking = (id: string, input: StBookingInput) =>
  request<StBookingDetail>(`/api/v1/sales-tracker/bookings/${id}`, { method: "PATCH", body: JSON.stringify(input) });
/** Deletes bookings for good, with their brokerage details and payments. */
export const apiStDeleteBookings = (ids: string[]) =>
  request<{ deleted: number }>(`/api/v1/sales-tracker/bookings/delete`, { method: "POST", body: JSON.stringify({ ids }) });
/** Deletes payments for good; their brokerage and booking statuses are worked out again. */
export const apiStDeletePayments = (ids: string[]) =>
  request<{ deleted: number }>(`/api/v1/sales-tracker/payments/delete`, { method: "POST", body: JSON.stringify({ ids }) });
export const apiStCancelBooking = (id: string) =>
  request<StBookingDetail>(`/api/v1/sales-tracker/bookings/${id}/cancel`, { method: "POST" });
export const apiStSaveBrokerage = (bookingId: string, items: { type: StBrokerageType; percentage: number; value: number }[]) =>
  request<StBookingDetail>(`/api/v1/sales-tracker/bookings/${bookingId}/brokerage`, { method: "PUT", body: JSON.stringify({ items }) });

export const apiStListBrokerages = (filters: StFilters, page: number, pageSize: number, openOnly = false) =>
  stList<StBrokerageRow>("brokerages", filters, page, pageSize, { openOnly: openOnly ? "true" : undefined });

export const apiStListPayments = (filters: StFilters, page: number, pageSize: number) =>
  stList<StPaymentRow>("payments", filters, page, pageSize);
export const apiStListOverdue = (filters: StFilters, page: number, pageSize: number, invoiceMonth?: string) =>
  stList<StOverdueRow>("overdue", filters, page, pageSize, { invoiceMonth });
export const apiStCreatePayment = (input: { brokerageId: string; percentage: number; value: number; invoiceNumber: string; taxType?: StTaxType | null }) =>
  request<{ paymentId: string }>("/api/v1/sales-tracker/payments", { method: "POST", body: JSON.stringify(input) });
export const apiStUpdatePayment = (
  id: string,
  input: { percentage?: number; value?: number; invoiceNumber?: string; invoiceRaisedDate?: string; paymentReceivedDate?: string; taxType?: StTaxType | null }
) => request<{ updated: boolean }>(`/api/v1/sales-tracker/payments/${id}`, { method: "PATCH", body: JSON.stringify(input) });
/** One step forward. From Invoice Raised, `to` = GST Pending or straight to Completed (default). */
export const apiStAdvancePayment = (id: string, date: string, invoiceNumber?: string, to?: "GST_PENDING" | "COMPLETED") =>
  request<{ updated: boolean }>(`/api/v1/sales-tracker/payments/${id}/advance`, {
    method: "POST",
    body: JSON.stringify({ date, invoiceNumber, to })
  });
export const apiStRejectPayment = (id: string) =>
  request<{ updated: boolean }>(`/api/v1/sales-tracker/payments/${id}/reject`, { method: "POST" });
