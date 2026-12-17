import { SUPER_ADMIN_EMAIL } from "./superAdmin";
import { isViewOnly } from "./viewOnlyAccess";

// Campaign information (Campaigns filters, Campaign columns, Active
// Campaigns) on the Reports pages and the Leads page is only for these
// accounts — nobody else, Admins included (Bhavuk, Dec 2026) — plus the
// Marketing department (16 Dec 2026). To give or take away access, change
// this list and deploy. Lower-case emails.
export const CAMPAIGN_ACCESS_EMAILS: readonly string[] = [
  SUPER_ADMIN_EMAIL, // Tech Admin
  "ajith@realhubb.in",
  "bhawesh@realhubb.in",
  "bhavuk@realhubb.in"
];

export function hasCampaignAccess(user: { email: string; role: string; department: string | null } | null | undefined): boolean {
  if (!user) return false;
  return CAMPAIGN_ACCESS_EMAILS.includes(user.email.trim().toLowerCase()) || (isViewOnly(user) && user.department === "MARKETING");
}

/** SQL for a users SELECT: `... AS can_view_campaigns` — same rule as hasCampaignAccess. */
export const CAN_VIEW_CAMPAIGNS_SQL =
  `(LOWER(email) IN (${CAMPAIGN_ACCESS_EMAILS.map(e => `'${e.replace(/'/g, "''")}'`).join(", ")}) OR (role = 'AGENT' AND department = 'MARKETING')) IS TRUE AS can_view_campaigns`;
