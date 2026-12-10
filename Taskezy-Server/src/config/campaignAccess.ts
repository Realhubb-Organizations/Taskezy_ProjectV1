import { SUPER_ADMIN_EMAIL } from "./superAdmin";

// Campaign information (Campaigns filters, Campaign columns, Active
// Campaigns) on the Reports pages and the Leads page is only for these
// accounts — nobody else, Admins included (Bhavuk, Dec 2026). To give or
// take away access, change this list and deploy. Lower-case emails.
export const CAMPAIGN_ACCESS_EMAILS: readonly string[] = [
  SUPER_ADMIN_EMAIL, // Tech Admin
  "ajith@realhubb.in",
  "bhawesh@realhubb.in",
  "bhavuk@realhubb.in"
];

export function hasCampaignAccess(email: string | null | undefined): boolean {
  return !!email && CAMPAIGN_ACCESS_EMAILS.includes(email.trim().toLowerCase());
}

/** SQL for a users SELECT: `... AS can_view_campaigns`, true for the emails above. */
export const CAN_VIEW_CAMPAIGNS_SQL =
  `(LOWER(email) IN (${CAMPAIGN_ACCESS_EMAILS.map(e => `'${e.replace(/'/g, "''")}'`).join(", ")})) AS can_view_campaigns`;
