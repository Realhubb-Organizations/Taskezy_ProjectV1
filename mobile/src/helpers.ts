// Small pieces copied from the web app so the phone shows exactly the same
// numbers, labels and masking. Source files are named on each section.
import type { ApiPendingTaskRow, ApiUser } from "./api";
// Only used inside functions (never at load time), so the two-way import with dataCalling.ts is safe.
import { normalizeCallResult } from "./dataCalling";
import { isHr, seesAllLeads } from "./viewOnlyAccess";

// ---------- Roles (frontend/src/context/AppContext.tsx, crm/dashboard/page.tsx) ----------

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: ApiUser["role"];
  roleType?: "Manager" | "Member";
  department: string | null;
  /** May see campaign information on Leads and Reports — the server's fixed list (config/campaignAccess.ts). */
  canViewCampaigns: boolean;
  /** May open HRMS (Dastak): the server's answer on /auth/me. */
  canOpenHrms: boolean;
}

export function toSessionUser(u: ApiUser): SessionUser {
  return {
    id: u.id,
    name: [u.first_name, u.last_name].filter(Boolean).join(" "),
    email: u.email,
    role: u.role,
    // HR has no sales role, whatever the account says (same as the website).
    roleType: isHr(u) ? undefined : u.role_type === "MANAGER" ? "Manager" : u.role_type === "MEMBER" ? "Member" : undefined,
    department: u.department,
    canViewCampaigns: u.can_view_campaigns ?? false,
    canOpenHrms: u.can_open_hrms ?? false
  };
}

export const isAdmin = (u: SessionUser) => u.role === "ADMIN";
export const isSalesMember = (u: SessionUser) => u.roleType === "Member" && u.role !== "ADMIN";
/** Campaigns filters / columns / Active Campaigns on Leads and Reports (website, Bhavuk Dec 2026). */
export const canViewCampaigns = (u: SessionUser) => !!u.canViewCampaigns;
export const isAdminOrManager = (u: SessionUser) => u.role === "ADMIN" || u.roleType === "Manager";
/** Team pages and badges: Admin, Managers and HR (view only). Buttons that change something keep using isAdminOrManager. */
export const seesTeam = (u: SessionUser) => isAdminOrManager(u) || isHr(u);

// Round profile badge letters (app/(app)/layout.tsx initialsFor).
export function initialsFor(name?: string): string {
  if (!name) return "U";
  // Words that start with a letter only, so "Kushagra (local test)" gives "KL", not "K(".
  const parts = name.trim().split(/\s+/).map(w => w.replace(/^[^\p{L}]+/u, "")).filter(Boolean);
  return ((parts[0]?.[0] || "") + (parts[1]?.[0] || "")).toUpperCase() || "U";
}

// ---------- Masking (frontend/src/lib/maskPII.ts) ----------
// Display-only. Admin and HR see real values; everyone else sees masked ones.

const PHONE_UNMASKED_EMAILS = ["santosh@realhubb.in"];

export function displayPhone(phone: string, user: SessionUser): string {
  if (seesAllLeads(user)) return phone;
  if (PHONE_UNMASKED_EMAILS.includes(user.email.trim().toLowerCase())) return phone;
  const digits = phone.replace(/\D/g, "");
  const plus = phone.trim().startsWith("+") ? "+" : "";
  if (digits.length <= 4) return "•".repeat(digits.length || 4);
  return `${plus}${digits.slice(0, 2)}${"•".repeat(digits.length - 4)}${digits.slice(-2)}`;
}

export function displayEmail(email: string, user: SessionUser): string {
  if (seesAllLeads(user)) return email;
  const at = email.indexOf("@");
  if (at <= 0) return "••••";
  const name = email.slice(0, at);
  const visible = name.slice(0, Math.min(2, name.length));
  return `${visible}${"•".repeat(Math.max(name.length - visible.length, 2))}${email.slice(at)}`;
}

// ---------- Date range (crm/dashboard/page.tsx, lib/dateRangeLabel.ts) ----------

export type DateRangeKey = "today" | "yesterday" | "week" | "month" | "all" | "custom";
export interface CustomRange { start: string; end: string } // YYYY-MM-DD

export const DATE_RANGE_OPTIONS: { value: Exclude<DateRangeKey, "custom">; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "week", label: "This Week" },
  { value: "month", label: "This Month" },
  { value: "all", label: "All Time" }
];

const pad = (n: number) => String(n).padStart(2, "0");
export const toYMD = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function serverDateBounds(
  range: DateRangeKey,
  custom: CustomRange | null,
  now = new Date(),
  /** monthEndsToday: "This Month" runs 1st → today (web DateRangePicker quick range) instead of 1st → month end. */
  opts: { monthEndsToday?: boolean } = {}
): { dateFrom?: string; dateTo?: string } {
  if (range === "all") return {};
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (range === "today") return { dateFrom: toYMD(startOfToday), dateTo: toYMD(startOfToday) };
  if (range === "yesterday") {
    const y = new Date(startOfToday);
    y.setDate(y.getDate() - 1);
    return { dateFrom: toYMD(y), dateTo: toYMD(y) };
  }
  if (range === "week") {
    const weekAgo = new Date(startOfToday);
    weekAgo.setDate(weekAgo.getDate() - 6);
    return { dateFrom: toYMD(weekAgo), dateTo: toYMD(startOfToday) };
  }
  if (range === "custom") {
    if (!custom) return {};
    return { dateFrom: custom.start, dateTo: custom.end };
  }
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const monthEnd = opts.monthEndsToday ? startOfToday : new Date(now.getFullYear(), now.getMonth() + 1, 0);
  return { dateFrom: toYMD(monthStart), dateTo: toYMD(monthEnd) };
}

export function dateRangeLabel(range: DateRangeKey, custom: CustomRange | null): string {
  if (range === "custom" && custom) {
    const fmt = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
    return custom.start === custom.end ? fmt(custom.start) : `${fmt(custom.start)} – ${fmt(custom.end)}`;
  }
  return DATE_RANGE_OPTIONS.find(o => o.value === range)?.label ?? "Custom";
}

// Task tables follow the Date Range by each task's due date; All Time keeps every task.
export function tasksInRange(tasks: ApiPendingTaskRow[], bounds: { dateFrom?: string; dateTo?: string }): ApiPendingTaskRow[] {
  const { dateFrom, dateTo } = bounds;
  if (!dateFrom || !dateTo) return tasks;
  return tasks.filter(t => {
    if (!t.dueAt) return false;
    const d = new Date(t.dueAt);
    if (isNaN(d.getTime())) return false;
    const day = toYMD(d);
    return day >= dateFrom && day <= dateTo;
  });
}

// ---------- Task buckets (frontend/src/lib/salesPendingTasks.ts) ----------

export const TASK_GRACE_MS = 10 * 60_000;
export type TaskBucket = "missed" | "pending" | "upcoming";

export interface PendingTask extends Omit<ApiPendingTaskRow, "dueAt"> {
  dueAt: Date | null;
  bucket: TaskBucket;
}

const bucketFor = (dueAt: Date | null, now: Date): TaskBucket => {
  if (!dueAt) return "missed";
  const overdueBy = now.getTime() - dueAt.getTime();
  if (overdueBy < 0) return "upcoming";
  return overdueBy <= TASK_GRACE_MS ? "pending" : "missed";
};

export function applyTaskBuckets(raw: ApiPendingTaskRow[], now: Date): PendingTask[] {
  const tasks: PendingTask[] = raw.map(r => {
    const d = r.dueAt ? new Date(r.dueAt) : null;
    const dueAt = d && !isNaN(d.getTime()) ? d : null;
    // Old call results (Called, Wrong Number) read as today's ones, like the web.
    const call = normalizeCallResult(r.callStatus, r.callSubStatus);
    return {
      ...r, dueAt, bucket: r.forceMissed ? "missed" : bucketFor(dueAt, now),
      callStatus: call.callStatus, callSubStatus: call.callSubStatus
    };
  });
  const order: Record<TaskBucket, number> = { missed: 0, pending: 1, upcoming: 2 };
  return tasks.sort((a, b) => {
    if (a.bucket !== b.bucket) return order[a.bucket] - order[b.bucket];
    const at = a.dueAt?.getTime() ?? 0;
    const bt = b.dueAt?.getTime() ?? 0;
    return a.bucket === "missed" ? bt - at : at - bt;
  });
}

// Admin/Manager team table tabs (components/dashboard/TeamTasksTable.tsx).
export type TeamTaskTab = "all" | "pending";
export const TAB_BUCKETS: Record<TeamTaskTab, TaskBucket[]> = {
  all: ["upcoming", "pending", "missed"],
  pending: ["pending", "missed"]
};

export const NOT_CALLED_YET = "Not called yet";

export const formatTaskDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const formatTaskClock = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
