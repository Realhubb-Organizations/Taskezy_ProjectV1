// Campaigns page downloads — same file names, columns and values as the
// website (dashboard/crm/campaigns/page.tsx exportBreakdownCsv /
// exportQualifiedLeadsCsv). Not recorded in Download History (the website
// only records Reports page downloads).
import { apiGetCampaignStatusBreakdown, apiListCampaignLeadsPage, CampaignLeadFilters, CampaignStatusBreakdownRow } from "./apiCampaigns";
import { collectPages } from "./api";
import type { ApiLeadRow } from "./api";
import { downloadCsv, maskEmail, maskPhone } from "./download";
import { isAdmin, SessionUser } from "./helpers";
import { formatFollowupDate, formatFollowupTime, nextCallFor } from "./dataCalling";
import { statusOf } from "./leadStatus";

/** Analytics → Property tab (the rows shown, every page). */
export function downloadPropertyBreakdown(rows: {
  property: string; campaigns: unknown[]; platforms: string[]; totalLeads: number; qualifiedLeads: number; cpl: number; qcpl: number; spend: number;
}[]): Promise<void> {
  return downloadCsv(
    "campaigns-property-breakdown.csv",
    ["Property", "Campaigns", "Source", "Total Leads", "Qualified Leads", "CPL", "QCPL", "Spend"],
    rows.map(r => [r.property, r.campaigns.length, r.platforms.join("/"), r.totalLeads, r.qualifiedLeads, r.cpl.toFixed(2), r.qcpl.toFixed(2), r.spend.toFixed(2)])
  );
}

/** Analytics → Status tab: every (campaign, day) row for the range, not just the loaded ones. */
export async function downloadStatusBreakdown(dateFrom: string, dateTo: string, campaigns?: string[]): Promise<void> {
  // Same pages as one-by-one, fetched a few at a time.
  const all: CampaignStatusBreakdownRow[] = await collectPages(page => apiGetCampaignStatusBreakdown(page, 500, dateFrom, dateTo, campaigns));
  await downloadCsv(
    "campaigns-status-breakdown.csv",
    ["Date", "Campaign", "Total Leads", "Call Back", "Follow ups", "Site Visits", "Dead", "RNR", "Low Budget"],
    all.map(r => [r.date, r.campaign, r.totalLeads, r.callBack, r.followUps, r.siteVisits, r.dead, r.rnr, r.lowBudget])
  );
}

// Website lib/followups.ts formatNextFollowup(nextCallFor(lead)):
// "05 Dec 2026, 03:30 pm", with "Overdue: " once past the 10-minute window.
export function nextCallText(taskDueAt: string | null | undefined): string {
  const next = nextCallFor(taskDueAt ?? undefined);
  if (!next) return "—";
  const text = `${formatFollowupDate(next.at)}, ${formatFollowupTime(next.at)}`;
  return next.overdue ? `Overdue: ${text}` : text;
}

export const latestLogMessage = (l: ApiLeadRow) => {
  if (!l.logs || l.logs.length === 0) return "No feedback yet";
  return [...l.logs].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())[0].message;
};

/** Deep Dive → Qualified Leads list: every matching lead (with the search typed). */
export async function downloadQualifiedLeads(filters: CampaignLeadFilters, search: string, user: SessionUser, sortDir?: "asc" | "desc"): Promise<void> {
  const admin = isAdmin(user);
  const all: ApiLeadRow[] = await collectPages(page => apiListCampaignLeadsPage(page, 500, { ...filters, search: search || undefined, sortDir }));
  await downloadCsv(
    "qualified-leads.csv",
    ["Lead Name", "Phone", "Email", "Status", "Assigned To", "Date", "Notes", "Next Call Date", "Campaign"],
    all.map(l => [
      l.name, admin ? l.phone : maskPhone(l.phone, user), admin ? (l.email ?? "") : maskEmail(l.email || ""), statusOf(l.status_code), l.assigned_agent_name,
      l.created_at || "—", latestLogMessage(l), nextCallText(l.task_due_at), l.campaign || l.source || "—"
    ])
  );
}
