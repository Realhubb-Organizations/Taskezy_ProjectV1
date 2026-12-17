import { isHr } from "./viewOnlyAccess";

// Finance → Sales Tracker is open to these accounts and to HR only — they can
// see and do everything in it; nobody else (Admins included) can reach it.
// Mirrors Taskezy-Server/src/config/salesTracker.ts, which enforces the same.
const SALES_TRACKER_EMAILS = [
  "bhavuk@realhubb.in",
  "kushagra@realhubb.in",
  "rakesh@realhubb.in",
  "sanjeev@realhubb.in",
  "srikanth@realhubb.in"
];

export function hasSalesTrackerAccess(user: { email?: string; role: string; department?: string } | null): boolean {
  return (!!user?.email && SALES_TRACKER_EMAILS.includes(user.email.trim().toLowerCase())) || isHr(user);
}
