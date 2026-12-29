// CRM menu items, icons and who can see them — same as the website's
// app/(app)/layout.tsx (crmItems, checkUserAccess, mobileNavLayout).
import type { ImageSourcePropType } from "react-native";
import { Building, Radio, type LucideIcon } from "lucide-react-native";
import { isAdmin, SessionUser } from "./helpers";
import { hasSalesTrackerAccess } from "./salesTracker";
import { HR_PAGES, isHr } from "./viewOnlyAccess";

export type CrmNavName =
  | "Dashboard" | "Properties" | "Leads" | "Campaigns" | "Data Calling"
  | "Call Log" | "Settings" | "Reports";
// The website's static sidebar links below the groups (layout.tsx staticBottomLinks).
export type StaticNavName = "Organization" | "Team Activity";
// Finance group: only the Sales Tracker, for its named accounts (salesTracker.ts).
export type FinanceNavName = "Sales PNL";
export type NavName = CrmNavName | StaticNavName | FinanceNavName;

export const NAV_ICONS: Record<CrmNavName, ImageSourcePropType> = {
  Dashboard: require("../assets/nav/dashboard.png"),
  Properties: require("../assets/nav/properties.png"),
  Leads: require("../assets/nav/leads.png"),
  Campaigns: require("../assets/nav/campaigns.png"),
  "Data Calling": require("../assets/nav/data-calling.png"),
  "Call Log": require("../assets/nav/call-log.png"),
  Settings: require("../assets/nav/settings.png"),
  Reports: require("../assets/nav/reports.png")
};

// Website uses lucide icons for these two (Building, Radio).
export const STATIC_NAV_ICONS: Record<StaticNavName, LucideIcon> = {
  Organization: Building,
  "Team Activity": Radio
};

const CRM_ITEMS: CrmNavName[] = ["Dashboard", "Properties", "Leads", "Campaigns", "Data Calling", "Call Log", "Settings", "Reports"];

// Website checkUserAccess on the CRM group's base link: the whole CRM group
// (Properties and Reports too) is for Admin, the SALES department, and HR (view only).
export const hasCrmAccess = (user: SessionUser) => isAdmin(user) || user.department === "SALES" || isHr(user);

// Campaigns and Settings are Admin-only within CRM.
function canOpen(user: SessionUser, name: CrmNavName): boolean {
  if (isAdmin(user)) return true;
  if (!hasCrmAccess(user)) return false;
  if (isHr(user)) return HR_PAGES.some(p => p === name);
  return name !== "Campaigns" && name !== "Settings";
}

export function crmMenuItems(user: SessionUser): CrmNavName[] {
  return CRM_ITEMS.filter(n => canOpen(user, n));
}

// Website layout.tsx financeItems: Sales PNL, open to the Sales Tracker accounts and HR.
export function financeMenuItems(user: SessionUser): FinanceNavName[] {
  return hasSalesTrackerAccess(user.email) || isHr(user) ? ["Sales PNL"] : [];
}

// Website: SHOW_SIDEBAR_EXTRA_LINKS in app/(app)/layout.tsx — Organization
// and Team Activity are hidden from its sidebar for now. Flip both together.
export const SHOW_SIDEBAR_EXTRA_LINKS = false;

// Website checkUserAccess: Team Activity is Admin-only; Organization is open
// to every signed-in user.
export function staticMenuItems(user: SessionUser): StaticNavName[] {
  if (!SHOW_SIDEBAR_EXTRA_LINKS) return [];
  const items: StaticNavName[] = ["Organization", "Team Activity"];
  return items.filter(n => n !== "Team Activity" || isAdmin(user));
}

// Bottom bar: 2 left, Dashboard in the middle, 2 right. Campaigns is
// Admin-only, so sales people get Call Log in that slot and HR gets
// Properties (for the others, Properties stays in the ☰ menu only).
export function bottomBarItems(user: SessionUser): { left: CrmNavName[]; right: CrmNavName[] } {
  const allowed = new Set(crmMenuItems(user));
  const left: CrmNavName[] = ["Leads", "Data Calling"];
  const right: CrmNavName[] = isAdmin(user) ? ["Campaigns", "Reports"] : [isHr(user) ? "Properties" : "Call Log", "Reports"];
  return { left: left.filter(n => allowed.has(n)), right: right.filter(n => allowed.has(n)) };
}

// Short names under the bottom-bar icons.
export const tabLabel = (name: NavName) => (name === "Data Calling" ? "Calling" : name);
