// Team Reports downloads — same report names, file names, columns and
// values as the website (components/reports/TeamReports.tsx downloadSalespeople /
// downloadSiteVisits, MissedTaskReport.tsx download). Each one is recorded
// first (Download History) via downloadReportCsv.
import { apiListReportLeadsPage, apiListTeamMissedTasks, ReportLeadFilters, TeamReport, TeamReportFilters, TeamReportSalespersonRow, TeamSiteVisitLead } from "./apiReports";
import { downloadReportCsv, maskEmail, maskPhone, ReportExportFilters } from "./download";
import { SessionUser } from "./helpers";
import { seesAllLeads } from "./viewOnlyAccess";
import { statusOf } from "./leadStatus";
import { formatDate, formatDateTime } from "./reportDetail";

export const REPORTS_ALL_TIME_START = "2000-01-01";

/** The page's filters as people read them (saved with the download record). */
export function teamExportFilters(f: {
  dataCalling: boolean;
  range: { start: string; end: string };
  campaigns: string[];
  properties: string[];
  teams: string[]; // already "X's team"
  sources: string[]; // labels
  subSources: string[];
  salespeople: string[]; // names
}): ReportExportFilters {
  const allTime = f.range.start === REPORTS_ALL_TIME_START;
  return {
    View: f.dataCalling ? "Data Calling" : "Leads",
    "Date Range": allTime ? "All Time" : `${f.range.start} to ${f.range.end}`,
    ...(f.campaigns.length > 0 && !f.dataCalling ? { Campaigns: f.campaigns } : {}),
    ...(f.properties.length > 0 ? { Property: f.properties } : {}),
    ...(f.teams.length > 0 ? { Team: f.teams } : {}),
    ...(!f.dataCalling && f.sources.length > 0 ? { Source: f.sources } : {}),
    ...(f.dataCalling && f.subSources.length > 0 ? { "Sub-Source": f.subSources } : {}),
    ...(f.salespeople.length > 0 ? { Salesperson: f.salespeople } : {})
  };
}

const fileTagOf = (range: { start: string; end: string }) =>
  range.start === REPORTS_ALL_TIME_START ? "all_time" : `${range.start}_to_${range.end}`;

/** Salesperson Leads Report (both views). */
export function downloadSalespeople(p: {
  dataCalling: boolean;
  range: { start: string; end: string };
  exportFilters: ReportExportFilters;
  columns: { label: string; value: (r: TeamReportSalespersonRow) => number }[];
  rows: TeamReportSalespersonRow[];
}): Promise<void> {
  return downloadReportCsv(
    "Team Reports · Salesperson Leads Report",
    p.exportFilters,
    `salesperson-${p.dataCalling ? "data-calling" : "leads"}-report_${fileTagOf(p.range)}.csv`,
    ["Salesperson Name", ...p.columns.map(c => c.label)],
    p.rows.map(r => [r.name, ...p.columns.map(c => c.value(r))])
  );
}

/** Salesperson Site Visit Report. Phone is masked as on the website (its maskPhone). */
export function downloadSiteVisits(p: {
  range: { start: string; end: string };
  exportFilters: ReportExportFilters;
  report: TeamReport;
  q2svOf: (r: TeamSiteVisitLead) => string;
  user: SessionUser;
}): Promise<void> {
  return downloadReportCsv(
    "Team Reports · Salesperson Site Visit Report",
    p.exportFilters,
    `salesperson-site-visit-report_${fileTagOf(p.range)}.csv`,
    ["Lead Name", "Phone", "Salesperson", "SV Schedule Date", "SV Done Date", "SV Reschedule Date", "Reschedule Reason", "SV Missed", "Reschedule Count", "Q2SV %age", "SV Missed Tasks", "Next Call Date"],
    p.report.siteVisits.leads.map(r => [
      r.name, maskPhone(r.phone, p.user), r.salesperson ?? "", formatDate(r.scheduledAt), r.doneAt ? formatDate(r.doneAt) : r.done ? "Done" : "-",
      formatDate(r.rescheduledAt), r.rescheduleReason ?? "-", r.missedCount, r.rescheduleCount, p.q2svOf(r), r.allMissedCount, formatDateTime(r.nextCallAt)
    ])
  );
}

// ---------- Salesperson Missed Task Report ----------

const pad = (n: number) => String(n).padStart(2, "0");
const taskTime = (iso: string | null | undefined) => {
  if (!iso) return "- ";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "- ";
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};
const latestLog = (logs: { message: string; timestamp: string }[] | undefined) =>
  [...(logs || [])].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())[0]?.message;
const feedbackOf = (notes: string | null | undefined, fallback?: string) => notes?.trim() || fallback || "-";

/** Every row of the current tab with the current filters (website MissedTaskReport download). */
export async function downloadMissedTasks(p: {
  tab: "leads" | "followups";
  filters: TeamReportFilters;
  baseDrill: ReportLeadFilters;
  search: string;
  statusCodes: string[];
  statusLabels: string[];
  exportFilters: ReportExportFilters;
  user: SessionUser;
}): Promise<void> {
  const unmasked = seesAllLeads(p.user);
  type Out = { time: string; name: string; phone: string; email: string; status: string; agent: string; feedback: string };
  const all: Out[] = [];
  for (let page = 1; page <= 40; page++) {
    if (p.tab === "leads") {
      const res = await apiListReportLeadsPage(page, 500, {
        ...p.baseDrill, missedOnly: true, status: p.statusCodes.length > 0 ? p.statusCodes : undefined, search: p.search || undefined
      });
      res.rows.forEach(l => all.push({
        time: taskTime(l.assigned_at ?? l.created_at), name: l.name, phone: l.phone ?? "", email: l.email ?? "",
        status: statusOf(l.status_code), agent: l.assigned_agent_name ?? "", feedback: feedbackOf(l.notes, latestLog(l.logs))
      }));
      if (all.length >= res.totalCount || res.rows.length === 0) break;
    } else {
      const res = await apiListTeamMissedTasks(p.filters, page, 100, { search: p.search || undefined, leadStatus: p.statusCodes });
      res.rows.forEach(r => all.push({
        time: taskTime(r.scheduled_at), name: r.lead_name, phone: r.phone ?? "", email: r.email ?? "",
        status: statusOf(r.lead_status), agent: r.lead_agent_name ?? "", feedback: feedbackOf(r.notes)
      }));
      if (all.length >= res.totalCount || res.rows.length === 0) break;
    }
  }
  await downloadReportCsv(
    `Team Reports · Salesperson Missed Task Report · ${p.tab === "leads" ? "Missed Leads" : "Missed Followups"}`,
    {
      ...p.exportFilters,
      ...(p.search ? { "Lead Name": p.search } : {}),
      ...(p.statusLabels.length > 0 ? { Status: p.statusLabels } : {})
    },
    `${p.tab === "leads" ? "missed-leads" : "missed-followups"}_${p.filters.dateFrom ?? ""}_to_${p.filters.dateTo ?? ""}.csv`,
    ["Task Time", "Lead Name", "Phone", "Email", "Status", "Salesperson", "Feedback"],
    all.map(r => [
      r.time,
      r.name,
      unmasked ? r.phone : maskPhone(r.phone, p.user),
      r.email ? (unmasked ? r.email : maskEmail(r.email)) : "",
      r.status,
      r.agent,
      r.feedback
    ])
  );
}
