// Colours taken from the web app (globals.css + crm/dashboard/page.tsx) so the
// phone looks like the same product.
import type { TaskBucket } from "./helpers";

export const colors = {
  primary: "#0B0447", // .ui-btn-primary
  navIcon: "#1E2A5A", // web sidebar icon navy (NAV_ICON_NAVY)
  navy: "#0B1E6E", // TeamTasksTable active tab
  headerBar: "#ECECEC", // Date Range bar
  page: "#F5F6F8",
  white: "#FFFFFF",
  text: "#0F172A", // slate-900
  textMid: "#334155", // slate-700
  textSoft: "#64748B", // slate-500
  textFaint: "#94A3B8", // slate-400
  border: "#E2E8F0", // slate-200
  link: "#2563EB", // blue-600
  activeCard: "#EFF6FF", // blue-50
  // Light fill for chips, days and selected-but-light states — a cool grey-blue
  // (never lavender) so everything reads navy, not purple.
  tint: "#EAF0F7",
  tintBorder: "#C9D6E6",
  error: "#DC2626",
  amberBg: "#FFFBEB",
  amberBorder: "#FDE68A",
  amberText: "#92400E"
};

// Stat card number colours (statCards in crm/dashboard/page.tsx).
export const statColor = {
  black: "#0F172A",
  blue: "#0084FF",
  red: "#FF0000",
  orange: "#FF8C00",
  green: "#015814"
};

// Pending Tasks row colours (SalesPendingTasksTable.tsx BUCKET_STYLES).
export const bucketStyle: Record<TaskBucket, { bg: string; border: string; dot: string; label: string; text: string }> = {
  missed: { bg: "#FFF5F1", border: "#F5D0C2", dot: "#E8906F", label: "Missed", text: "#C2410C" },
  pending: { bg: "#FEFFE8", border: "#E4E79A", dot: "#C9CD3C", label: "Pending", text: "#A16207" },
  upcoming: { bg: "#F0F9FF", border: "#BAE6FD", dot: "#3FA9D6", label: "Upcoming", text: "#0369A1" }
};
