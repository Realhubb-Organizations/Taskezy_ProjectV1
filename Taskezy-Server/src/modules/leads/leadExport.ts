import { query } from "../../db/pool";
import { ApiError } from "../../utils/ApiError";
import { logger } from "../../utils/logger";
import { isEmailEnabled, sendEmail } from "../../utils/mailer";
import { BUSINESS_TIMEZONE } from "../../utils/businessDate";
import { AccessTokenPayload } from "../../utils/tokens";
import { LEAD_EXPORT_MAX_ROWS, LEAD_EXPORT_NOTIFY_EMAILS } from "../../config/leadExport";
import * as repo from "./leads.repository";
import { scopeForCaller } from "./leads.service";

// Leads page → Download (Managers only). The Manager must give a reason; the
// file holds every lead matching the table's current filters, within the
// Manager's own scope (them + their direct reports, scopeForCaller). Each
// export is recorded in lead_exports (migration 072) and emailed to
// LEAD_EXPORT_NOTIFY_EMAILS. No email, no file: if the email can't be sent the
// export is refused, so no export goes unreported.

export interface LeadExportFilters {
  status?: string[];
  assignedAgentId?: string[];
  campaign?: string[];
  sourceBucket?: string[];
  propertyId?: string[];
  noProperty?: boolean;
  dateFrom?: string;
  dateTo?: string;
  search?: string;
  excludeBulkUpload?: boolean;
  sortDir?: "asc" | "desc";
  /** The Status filter's Qualified / Unqualified options. */
  qualifiedOnly?: boolean;
  unqualifiedOnly?: boolean;
}

const NO_PROPERTY = "No property";

/** Only a sales Manager (not an Admin) can export — mirrors LeadDashboard's isManager. */
export function canExportLeads(caller: AccessTokenPayload): boolean {
  return caller.roleType === "MANAGER" && caller.role !== "ADMIN";
}

export async function exportLeads(caller: AccessTokenPayload, filters: LeadExportFilters, reason: string) {
  if (!canExportLeads(caller)) throw ApiError.forbidden("Only managers can export leads.");
  if (!isEmailEnabled()) {
    throw ApiError.internal("Lead export is unavailable right now (email isn't set up). Please contact Tech.");
  }

  const { rows, totalCount } = await repo.findForExport(
    {
      statusCodes: filters.status,
      assignedAgentId: filters.assignedAgentId,
      campaign: filters.campaign,
      sourceBucket: filters.sourceBucket,
      propertyId: filters.propertyId,
      noProperty: filters.noProperty,
      dateFrom: filters.dateFrom,
      dateTo: filters.dateTo,
      search: filters.search,
      excludeBulkUpload: filters.excludeBulkUpload,
      sortDir: filters.sortDir,
      qualifiedOnly: filters.qualifiedOnly,
      unqualifiedOnly: filters.unqualifiedOnly,
      scopedToAgentIds: await scopeForCaller(caller)
    },
    LEAD_EXPORT_MAX_ROWS
  );
  if (totalCount === 0) throw ApiError.badRequest("There are no leads to export with these filters.");
  if (totalCount > LEAD_EXPORT_MAX_ROWS) {
    throw ApiError.badRequest(
      `${totalCount.toLocaleString("en-IN")} leads match. One export can hold up to ${LEAD_EXPORT_MAX_ROWS.toLocaleString("en-IN")}: narrow the filters and try again.`
    );
  }

  const propertyCounts: Record<string, number> = {};
  for (const r of rows) {
    const key = r.property_name || NO_PROPERTY;
    propertyCounts[key] = (propertyCounts[key] ?? 0) + 1;
  }

  const { rows: me } = await query<{ name: string }>(
    `SELECT first_name || COALESCE(' ' || last_name, '') AS name FROM users WHERE id = $1`,
    [caller.sub]
  );
  const managerName = me[0]?.name || caller.name;

  const { rows: saved } = await query<{ id: string; created_at: Date }>(
    `INSERT INTO lead_exports (exported_by, exported_by_name, reason, lead_count, property_counts, filters)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, created_at`,
    [caller.sub, managerName, reason, rows.length, JSON.stringify(propertyCounts), JSON.stringify(filters)]
  );
  const exportId = saved[0].id;
  const when = saved[0].created_at;

  try {
    await sendExportEmail(managerName, rows.length, propertyCounts, reason, when);
    await query(`UPDATE lead_exports SET email_sent = true WHERE id = $1`, [exportId]);
  } catch (err) {
    logger.error({ err, exportId }, "Lead export email failed; export refused");
    throw ApiError.internal("Couldn't send the export notification email, so the export was stopped. Please try again.");
  }

  return { csv: toCsv(rows), fileName: `leads-export-${businessDay(when)}.csv`, count: rows.length };
}

function businessDay(d: Date): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone: BUSINESS_TIMEZONE }).format(d);
}

function businessDateTime(d: Date): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: BUSINESS_TIMEZONE, day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true
  }).format(d);
}

async function sendExportEmail(manager: string, count: number, propertyCounts: Record<string, number>, reason: string, when: Date) {
  const at = businessDateTime(when);
  const properties = Object.entries(propertyCounts).sort((a, b) => b[1] - a[1]);
  const propertyNames = properties.map(([name]) => name);
  const propertySummary = propertyNames.length <= 3 ? propertyNames.join(", ") : `${propertyNames.length} properties`;
  const subject = `Leads exported: ${manager} exported ${count} leads (${propertySummary})`;

  const text =
    `${manager} exported ${count} leads from Taskezy on ${at}.\n\n` +
    `Property:\n${properties.map(([n, c]) => `  ${n}: ${c}`).join("\n")}\n\n` +
    `Reason: ${reason}\n\n— Taskezy`;
  const html =
    `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111827">` +
    `<p><b>${escapeHtml(manager)}</b> exported <b>${count}</b> leads from Taskezy on <b>${escapeHtml(at)}</b>.</p>` +
    `<table style="border-collapse:collapse;margin:8px 0">` +
    `<tr><th style="text-align:left;padding:4px 12px 4px 0;border-bottom:1px solid #e5e7eb">Property</th>` +
    `<th style="text-align:right;padding:4px 0;border-bottom:1px solid #e5e7eb">Leads</th></tr>` +
    properties.map(([n, c]) =>
      `<tr><td style="padding:4px 12px 4px 0">${escapeHtml(n)}</td><td style="text-align:right;padding:4px 0">${c}</td></tr>`
    ).join("") +
    `</table>` +
    `<p><b>Reason:</b> ${escapeHtml(reason)}</p>` +
    `<p>— Taskezy</p></div>`;

  await sendEmail(LEAD_EXPORT_NOTIFY_EMAILS.join(", "), subject, text, html);
}

const CSV_HEADER = ["Name", "Phone", "Email", "Status", "Assigned To", "Property", "Source", "Campaign", "Created On", "Notes"];

function toCsv(rows: repo.LeadExportRow[]): string {
  const lines = [CSV_HEADER, ...rows.map(r => [
    r.name, r.phone, r.email ?? "", r.status_label, r.assigned_agent_name, r.property_name ?? "",
    r.source ?? "", r.campaign ?? "", businessDateTime(new Date(r.created_at)), r.notes ?? ""
  ])];
  // BOM so Excel opens it as UTF-8.
  // Column 1 (Phone) is always digits or +digits, so it's left as is.
  return "﻿" + lines.map(line => line.map((v, i) => csvCell(v, i !== 1)).join(",")).join("\r\n");
}

function csvCell(value: string, guardFormula: boolean): string {
  // A leading = + - @ would run as a formula in Excel; prefix with ' to keep it text.
  const safe = guardFormula && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}
