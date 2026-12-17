// Marketing and HR see every lead, with full phone numbers and emails, but
// change none. Mirrors Taskezy-Server/src/config/viewOnlyAccess.ts (the server
// enforces it; here it only decides what each page shows).
type AccessUser = { role: string; department?: string | null } | null | undefined;

export function isViewOnly(user: AccessUser): boolean {
  return user?.role === "AGENT" && (user.department === "MARKETING" || user.department === "HR");
}

export function isMarketing(user: AccessUser): boolean {
  return isViewOnly(user) && user?.department === "MARKETING";
}

export function isHr(user: AccessUser): boolean {
  return isViewOnly(user) && user?.department === "HR";
}

// Pages both open, then each department's own. Anything not listed shows
// Access Denied. (HR's Sales PNL is in lib/salesTracker.ts.)
const SHARED_PAGES = ["/home", "/crm/dashboard", "/dashboard/properties", "/dashboard/crm", "/dashboard/reports"];
const MARKETING_PAGES = [...SHARED_PAGES, "/dashboard/crm/campaigns", "/dashboard/settings", "/dashboard/settings/integrations"];
const HR_PAGES = [...SHARED_PAGES, "/dashboard/crm/data-calling"];

export function canViewOnlyOpen(user: AccessUser, path: string): boolean {
  const pages = isMarketing(user) ? MARKETING_PAGES : isHr(user) ? HR_PAGES : [];
  return pages.includes(path.split("?")[0].replace(/\/+$/, ""));
}
