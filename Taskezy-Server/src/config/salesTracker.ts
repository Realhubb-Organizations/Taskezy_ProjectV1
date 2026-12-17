import { isViewOnly } from "./viewOnlyAccess";

// Finance → Sales Tracker is open to these accounts and to HR only — they can
// see and do everything in it; nobody else (Admins included) can reach it.
// Mirrors frontend/src/lib/salesTracker.ts.
export const SALES_TRACKER_EMAILS = [
  "bhavuk@realhubb.in",
  "kushagra@realhubb.in",
  "rakesh@realhubb.in",
  "sanjeev@realhubb.in",
  "srikanth@realhubb.in"
];

export function hasSalesTrackerAccess(user: { email: string; role: string; department: string | null } | null | undefined): boolean {
  if (!user) return false;
  // HR is view only on leads, but not here.
  return SALES_TRACKER_EMAILS.includes(user.email.trim().toLowerCase()) || (isViewOnly(user) && user.department === "HR");
}
