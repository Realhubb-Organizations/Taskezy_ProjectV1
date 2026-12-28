// Where tapping a notification goes — a port of the website's
// notificationHref (lib/reportDetail.ts), used by the bell and the pop-up
// banner alike. The website routes to a URL; the app turns the same rules
// into one of these targets, which App opens.
import type { ApiNotificationRow } from "./api";
import type { AlertLeadFilters, MissedRecordFilters } from "./apiNotifications";
import type { CrmNavName } from "./nav";

/** What the website's alert-leads page shows (app: AlertLeadsScreen). */
export type AlertLeadsDetail =
  | { view: "missed-records"; title: string; filters: MissedRecordFilters }
  | { view: "leads"; title: string; filters: AlertLeadFilters };

export type NotificationTarget =
  /** Website: /dashboard/crm?openLead=… — the lead's details. */
  | { kind: "lead"; leadId: string }
  /** Website: /crm/dashboard/alert-leads?detail=… — a missed alert's frozen records, or a list of live leads. */
  | { kind: "alertLeads"; detail: AlertLeadsDetail }
  /**
   * Website: a plain page link (Leads, Data Calling, Reports, Properties, Campaigns, Settings).
   * `params`: the link's query the page reads — Reports' ?agentId=…&tab=… (reports/page.tsx).
   */
  | { kind: "section"; section: CrmNavName; params?: SectionParams }
  /** HRMS (Dastak), opened in the browser signed in (src/hrms.ts). */
  | { kind: "hrms" }
  /** Nothing to open (announcements), or a page the app doesn't have (Finance). */
  | { kind: "none" };

/** Query values a section page reads on open (website /dashboard/reports?agentId=…&tab=…). */
export interface SectionParams { agentId?: string; tab?: string }

const ALERT_LEADS_PATH = "/crm/dashboard/alert-leads";

function queryParam(link: string, name: string): string | null {
  const q = link.indexOf("?");
  if (q < 0) return null;
  for (const part of link.slice(q + 1).split("&")) {
    const eq = part.indexOf("=");
    const key = eq < 0 ? part : part.slice(0, eq);
    if (key === name) {
      try { return decodeURIComponent((eq < 0 ? "" : part.slice(eq + 1)).replace(/\+/g, " ")); } catch { return null; }
    }
  }
  return null;
}

function parseAlertLeadsDetail(raw: string | null): AlertLeadsDetail | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as AlertLeadsDetail;
    return d && typeof d === "object" && typeof d.title === "string" && (d.view === "leads" || d.view === "missed-records") ? d : null;
  } catch {
    return null;
  }
}

function storedDetail(link: string | null | undefined): AlertLeadsDetail | null {
  if (!link || (!link.startsWith("/dashboard/reports?") && !link.startsWith(`${ALERT_LEADS_PATH}?`))) return null;
  return parseAlertLeadsDetail(queryParam(link, "detail"));
}

// Missed alerts sent before they linked to their frozen records find them
// again by when they were sent (website legacyMissedRecordsHref).
const MISSED_SLA_TITLE = /^(\d+ )?(Team )?Leads? Missed SLA$/;
const MISSED_RUN_WINDOW_MS = 30_000;
const IST_OFFSET_MS = 330 * 60_000;

function legacyMissedRecords(n: ApiNotificationRow): AlertLeadsDetail | null {
  const isDigest = n.title.startsWith("Missed Leads Today:");
  const isLeadMiss = MISSED_SLA_TITLE.test(n.title);
  const isCallMiss = n.title === "Follow-up SLA Violation";
  if (!isDigest && !isLeadMiss && !isCallMiss) return null;
  const sentAt = new Date(n.created_at);
  if (isNaN(sentAt.getTime())) return null;
  const until = sentAt.toISOString();
  if (isDigest) {
    // The business day in India (Asia/Kolkata), as YYYY-MM-DD.
    const day = new Date(sentAt.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
    return { view: "missed-records", title: `Missed Leads on ${day}`, filters: { type: "LEAD", missedOn: day, missedUntil: until } };
  }
  const agentId = n.link?.match(/[?&]agentId=([^&]+)/)?.[1];
  return {
    view: "missed-records",
    title: n.title,
    filters: {
      type: isCallMiss ? "CALL" : "LEAD",
      missedFrom: new Date(sentAt.getTime() - MISSED_RUN_WINDOW_MS).toISOString(),
      missedUntil: until,
      leadIds: n.lead_id ? [n.lead_id] : undefined,
      agentId: agentId ? decodeURIComponent(agentId) : undefined
    }
  };
}

// Website page links → app sections. Anything else (HRMS, Finance)
// has no page in the app.
function sectionFor(link: string): CrmNavName | null {
  const path = link.split("?")[0].replace(/\/+$/, "");
  switch (path) {
    case "/crm/dashboard": return "Dashboard";
    case "/dashboard/crm": return "Leads";
    case "/dashboard/crm/data-calling": return "Data Calling";
    case "/dashboard/crm/campaigns": return "Campaigns";
    case "/dashboard/crm/call-log": return "Call Log";
    case "/dashboard/reports": return "Reports";
    case "/dashboard/properties": return "Properties";
    case "/dashboard/settings":
    case "/dashboard/settings/integrations": return "Settings";
    default: return null;
  }
}

/** Same rules, in the same order, as the website's notificationHref. */
export function notificationTarget(n: ApiNotificationRow): NotificationTarget {
  // HRMS (Dastak) has no screen in the app: its alerts open Dastak itself.
  if (n.system === "HRMS") return { kind: "hrms" };
  const stored = storedDetail(n.link);
  // A missed alert opens its frozen records — the leads as they were then.
  if (stored?.view === "missed-records") return { kind: "alertLeads", detail: stored };
  const legacy = legacyMissedRecords(n);
  if (legacy) return { kind: "alertLeads", detail: legacy };
  // A list of live leads (e.g. "Leads Reassigned To You").
  if (stored) return { kind: "alertLeads", detail: stored };
  // A CRM alert about one lead opens that lead.
  if (n.system === "CRM" && n.lead_id) return { kind: "lead", leadId: n.lead_id };
  const section = n.link ? sectionFor(n.link) : null;
  if (!section) return { kind: "none" };
  if (section === "Reports" && n.link) {
    const agentId = queryParam(n.link, "agentId") || undefined;
    const tab = queryParam(n.link, "tab") || undefined;
    if (agentId || tab) return { kind: "section", section, params: { agentId, tab } };
  }
  return { kind: "section", section };
}
