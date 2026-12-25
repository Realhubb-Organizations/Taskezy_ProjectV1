import { z } from "zod";
import { leadPhone } from "../../utils/validation";
import { LEAD_STATUS_CODES } from "./leadStatusTransitions";
import { ALL_CALL_SUB_STATUSES, CALL_STATUSES, callSubStatusProblem } from "./callResults";

// Express's default `qs` query parser turns a single `?status=A` into a bare
// string but repeated `?status=A&status=B` into an array — these two helpers
// normalize either shape into a plain array (or undefined if omitted) so the
// repository only ever has to deal with one shape.
const stringToArray = z.union([z.string(), z.array(z.string())])
  .optional()
  .transform(v => v === undefined ? undefined : (Array.isArray(v) ? v : [v]));

const uuidToArray = z.union([z.string().uuid(), z.array(z.string().uuid())])
  .optional()
  .transform(v => v === undefined ? undefined : (Array.isArray(v) ? v : [v]));

export const listLeadsQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  // 500 (was 100) — apiListAllLeads() pages through this endpoint to
  // reconstruct the full leads list for the frontend, and 100 meant ~91
  // sequential round trips at the ~9k leads this system already has (and
  // growing, with 100k+-row bulk uploads now possible). Still a real,
  // bounded cap against an abusive/malformed request, not "return
  // everything in one query" — just sized to cut that round-trip count by
  // 5x for the common "fetch everything" case.
  pageSize: z.coerce.number().int().positive().max(500).default(25),
  // Admin CRM's leads table lets admins check multiple statuses at once —
  // accepts either a single value or repeated query params and normalizes
  // both to an array.
  status: stringToArray,
  assignedAgentId: uuidToArray,
  // Matches lead.campaign || lead.source in the frontend's client-side
  // filter (see leads.repository.ts's findMany) — same multi-select shape
  // as status/assignedAgentId.
  campaign: stringToArray,
  // Plain ISO calendar-date bounds (YYYY-MM-DD) on created_at. The frontend
  // computes the actual boundaries from its date-range presets
  // (today/yesterday/week/month/custom) before sending the request.
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dateFrom must be YYYY-MM-DD").optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dateTo must be YYYY-MM-DD").optional(),
  search: z.string().trim().max(200).optional(),
  // "true" leaves out Data Calling leads (source "Bulk Upload"), which only
  // show on the Data Calling page until they're qualified.
  excludeBulkUpload: z.enum(["true", "false"]).optional().transform(v => v === "true"),
  // "true" leaves out every Data Calling lead, qualified or not — the
  // Campaigns page counts campaign-generated leads only (revived ones came
  // in through a real enquiry, so they stay).
  campaignLeadsOnly: z.enum(["true", "false"]).optional().transform(v => v === "true"),
  // Date column sort on the lead tables (by created_at). Left out = the
  // default order (most recently assigned first).
  sortDir: z.enum(["asc", "desc"]).optional(),
  // Which date sortDir sorts by: created (default) or assigned.
  sortField: z.enum(["created", "assigned"]).optional(),
  // Marketing Reports drill-downs: Meta / Google / Data source groups, and
  // case-insensitive campaign names (they also come from ad accounts).
  sourceBucket: z.union([z.enum(["META", "GOOGLE", "DATA"]), z.array(z.enum(["META", "GOOGLE", "DATA"]))])
    .optional()
    .transform(v => v === undefined ? undefined : (Array.isArray(v) ? v : [v])),
  campaignIgnoreCase: z.enum(["true", "false"]).optional().transform(v => v === "true"),
  // Team Reports' Data Calling drill-downs: only Data Calling leads (any
  // sub-source — same split as the Data Calling page), narrowed to some
  // sub-sources / call statuses / Qualified-Unqualified.
  dataCallingOnly: z.enum(["true", "false"]).optional().transform(v => v === "true"),
  // Only leads that have a salesperson ("Total Leads Assigned").
  assignedOnly: z.enum(["true", "false"]).optional().transform(v => v === "true"),
  subSource: stringToArray,
  callStatus: stringToArray,
  callSubStatus: stringToArray,
  // Team Reports' Call Made drill-down: leads these agents called with the
  // Call button, on these days (the call's day, not the lead's created date).
  calledBy: uuidToArray,
  calledFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "calledFrom must be YYYY-MM-DD").optional(),
  calledTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "calledTo must be YYYY-MM-DD").optional(),
  // Team Reports' Data Calling result drill-downs: the day the call status was
  // set (migration 059), and "Not Qualified" = called but not Connected + Qualified.
  resultFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "resultFrom must be YYYY-MM-DD").optional(),
  resultTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "resultTo must be YYYY-MM-DD").optional(),
  callNotQualified: z.enum(["true", "false"]).optional().transform(v => v === "true"),
  // Qualified / Unqualified drill-downs — the one rule (qualifiedLeads.ts),
  // which a plain status list can't express (RNR depends on a picked-up call).
  qualifiedOnly: z.enum(["true", "false"]).optional().transform(v => v === "true"),
  unqualifiedOnly: z.enum(["true", "false"]).optional().transform(v => v === "true"),
  // Already supported by buildLeadWhereClause/findMany (used by the Leads
  // Analytics tab's own aggregate) — just not previously exposed here.
  propertyId: uuidToArray,
  // "true" = also (or only, with no propertyId) leads with no property set —
  // the Property filter's "Not set" option. ORed with propertyId.
  noProperty: z.enum(["true", "false"]).optional().transform(v => v === "true"),
  // Live-clock SLA check (same predicate getAgentReportStats already counts
  // with), not a stored column — "true" keeps only leads not yet responded
  // to within SLA_MINUTES, or responded to later than that.
  missedOnly: z.enum(["true", "false"]).optional().transform(v => v === "true"),
  // The leads the missed-lead scheduler flagged on this business day
  // (leads.missed_notified_at) — the "Missed Leads Today" alert's list.
  missedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "missedOn must be YYYY-MM-DD").optional(),
  // Only those flagged up to this instant, so an older alert shows the
  // leads its own count covered, not the day's later misses too.
  missedUntil: z.string().datetime({ offset: true }).optional(),
  // Only those flagged at or after this instant — with missedUntil, the
  // leads one scheduler run flagged (an alert sent before it carried ids).
  missedFrom: z.string().datetime({ offset: true }).optional(),
  // "true" keeps only leads whose Next Call Date has passed (the red
  // OVERDUE in the Next Call Date column — tasks/taskDue.ts).
  overdueOnly: z.enum(["true", "false"]).optional().transform(v => v === "true"),
  // Exactly these leads — a notification about several leads opens just them.
  leadIds: uuidToArray,
  // "latest": each lead carries only its latest history entry plus log_count
  // (the website's lists). Left out, the full history comes back as before
  // (the mobile app and older website versions).
  history: z.enum(["latest"]).optional(),
  // The Data Calling page's own filters, read the way the page shows each
  // lead (dataCallingResult.ts): Call Status, Qualification Status, Call
  // Result, Property name ("Not set" = none) and salesperson names.
  dcCallResult: stringToArray,
  dcQualification: stringToArray,
  dcResultLabel: stringToArray,
  dcProperty: stringToArray,
  agentName: stringToArray,
  // What `search` looks in: "name" (Data Calling's table) or "nameAgent"
  // (name, phone or salesperson — its card lists). Left out = name or phone.
  searchIn: z.enum(["name", "nameAgent"]).optional(),
  // Leads called with the Call button on calledFrom..calledTo by the people
  // whose calls the caller sees (Data Calling's Calls Made list).
  calledAny: z.enum(["true", "false"]).optional().transform(v => v === "true")
});

// The Data Calling page's Delete All (every matching id) and filter choices:
// the list's filters, without paging, sorting or history.
export const leadFiltersOnlyQuerySchema = listLeadsQuerySchema.omit({ page: true, pageSize: true, sortDir: true, sortField: true, history: true });
// Delete All's ids: only ever for a Data Calling list, so a request that lost its filters can't list every lead.
export const leadIdsQuerySchema = leadFiltersOnlyQuerySchema.refine(q => q.dataCallingOnly, { message: "Only Data Calling leads can be listed here.", path: ["dataCallingOnly"] });

// Same filter shape as listLeadsQuerySchema (status/assignedAgentId/campaign/
// dateFrom/dateTo/search) minus page/pageSize, which are meaningless for an
// aggregate — a caller can pass the exact same filter query params to both
// `GET /` and `GET /stats` and get consistent, filter-matching results.
export const leadStatsQuerySchema = listLeadsQuerySchema.omit({ page: true, pageSize: true, sortDir: true, sortField: true, history: true });

// Leads page → Download (Managers only, leadExport.ts): the Leads table's
// own filters in the query string, the mandatory reason in the body.
export const exportLeadsQuerySchema = listLeadsQuerySchema.pick({
  status: true, assignedAgentId: true, campaign: true, sourceBucket: true, propertyId: true, noProperty: true,
  dateFrom: true, dateTo: true, search: true, excludeBulkUpload: true, sortDir: true,
  qualifiedOnly: true, unqualifiedOnly: true
});
export const exportLeadsBodySchema = z.object({
  reason: z.string().trim()
    .min(5, "Enter a reason for exporting these leads (at least 5 characters).")
    .max(500, "Keep the reason under 500 characters.")
});

// Drill-down panel's Campaign filter dropdown — same filter shape as
// leadStatsQuerySchema minus search/campaign (irrelevant to "what campaigns
// exist for this scope").
export const distinctCampaignsQuerySchema = leadStatsQuerySchema.omit({ search: true, campaign: true });

// Leads Analytics tab's own filter set (Property/Campaign/Date Range) —
// deliberately NOT listLeadsQuerySchema.omit(...) like leadStatsQuerySchema
// above, since this tab has no status/search filters but does have a
// Property one the plain Leads tab doesn't. excludeBulkUpload was missing
// here entirely (unlike every other admin stats endpoint) — this tab used
// to scan the bulk-loaded `leads` array client-side, which was already
// Bulk-Upload-excluded for free; moving the computation server-side never
// rebuilt that exclusion, so Data Calling leads were silently counted
// alongside real pipeline leads until this field was added.
export const leadAnalyticsStatsQuerySchema = z.object({
  propertyId: uuidToArray,
  // Member filter — used by the property card and RNR averages.
  assignedAgentId: uuidToArray,
  campaign: stringToArray,
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dateFrom must be YYYY-MM-DD").optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dateTo must be YYYY-MM-DD").optional(),
  excludeBulkUpload: z.enum(["true", "false"]).optional().transform(v => v === "true")
});

// Manager report's per-agent rollup (ManagerReports.tsx) — a date range
// plus the Source / Property filters every report has, same formats as the
// leads list; grouping by agent/manager/team happens server-side (GROUP BY)
// or client-side (the Individual/Team/Combined roll-up).
export const managerReportStatsQuerySchema = z.object({
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dateFrom must be YYYY-MM-DD").optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dateTo must be YYYY-MM-DD").optional(),
  sourceBucket: listLeadsQuerySchema.shape.sourceBucket,
  propertyId: listLeadsQuerySchema.shape.propertyId,
  noProperty: listLeadsQuerySchema.shape.noProperty
});

// Marketing Dashboard's cards and charts: date range + Source only, its other
// filters narrow the returned rows in the browser.
export const leadBreakdownQuerySchema = listLeadsQuerySchema.pick({
  dateFrom: true, dateTo: true, sourceBucket: true, excludeBulkUpload: true
});

// Numbers the website used to count from its full lead list (leadPageCounts.ts).
export const LEAD_PAGE_COUNT_PARTS = ["sources", "meta", "properties", "rnr", "agents"] as const;
export const leadPageCountsQuerySchema = z.object({
  part: z.enum(LEAD_PAGE_COUNT_PARTS),
  // RNR Analysis name search, as typed (not trimmed — the page never did).
  search: z.string().max(200).optional()
});

export const leadIdParamSchema = z.object({
  id: z.string().uuid()
});

export const bulkImportJobIdParamSchema = z.object({
  jobId: z.string().uuid()
});

export const createLeadSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(200),
  // "+91 98450 12345", "098450…" etc. are accepted and stored as 10 bare digits.
  phone: leadPhone,
  email: z.string().trim().email("Enter a valid email address").max(254).optional(),
  source: z.string().max(200).optional(),
  campaign: z.string().max(200).optional(),
  propertyId: z.string().uuid().optional(),
  assignedAgentId: z.string().uuid(),
  // Admin-only starting status (Upload New Lead's Status box); omitted = NEW_LEAD.
  // Revived is system-only, so it can't be picked here either.
  statusCode: z.enum(LEAD_STATUS_CODES).refine(c => c !== "REVIVED", "Revived Lead can't be picked by hand").optional()
});

export const updateLeadStatusSchema = z.object({
  statusCode: z.enum(LEAD_STATUS_CODES),
  // After a WhatsApp message: keep the lead's already-scheduled call (see
  // leads.service.ts updateLeadStatus).
  keepSchedule: z.boolean().optional(),
  // What the person saw (leadConflict.ts). Older apps don't send these.
  expectedStatus: z.string().max(40).optional()
});

// Data Calling's own, independent field (see migration 030) — separate
// endpoint from the main Lead Status above, since the two are no longer
// the same column and have no transition rules between them.
// Call results (migration 068): Connected and Not Reachable need a
// sub-status (callResults.ts); Call Back and RNR never carry one. A note
// is required with every call status update (saved as the lead's note in
// the same transaction; same rules as noteText below).
export const updateCallStatusSchema = z
  .object({
    callStatus: z.enum(CALL_STATUSES),
    callSubStatus: z.enum(ALL_CALL_SUB_STATUSES).nullable().optional(),
    note: z.string().trim().min(1, "Please write a note").max(2000, "Notes are limited to 2,000 characters"),
    expectedCallStatus: z.string().max(40).nullable().optional(),
    expectedCallSubStatus: z.string().max(60).nullable().optional()
  })
  .superRefine((d, ctx) => {
    const problem = callSubStatusProblem(d.callStatus, d.callSubStatus ?? null);
    if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem, path: ["callSubStatus"] });
  });

export const editLeadSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  email: z.string().email().optional().or(z.literal("")),
  source: z.string().max(200).optional(),
  campaign: z.string().max(200).optional(),
  propertyId: z.string().uuid().nullable().optional(),
  leadScore: z.number().int().min(0).max(100).optional()
}).refine((data) => Object.keys(data).length > 0, { message: "At least one field must be provided" });

// A note is required on every reassignment so the next agent knows why.
const noteText = z.string().trim().min(1, "Please write a note").max(2000, "Notes are limited to 2,000 characters");

export const reassignLeadSchema = z.object({
  newAgentId: z.string().uuid(),
  note: noteText,
  expectedAgentId: z.string().uuid().nullable().optional()
});

// Which of the lead's two property fields — the main Properties list, or
// Data Calling's own list (migration 055). Defaults to the main one.
const leadPropertyKind = z.enum(["MAIN", "DATA_CALLING"]).default("MAIN");

export const setLeadPropertySchema = z.object({
  propertyId: z.string().uuid().nullable(),
  kind: leadPropertyKind,
  expectedPropertyId: z.string().uuid().nullable().optional()
});

export const updateLeadNoteSchema = z.object({
  note: noteText,
  expectedNote: z.string().max(10000).nullable().optional()
});

export const bulkDeleteLeadsSchema = z.object({
  leadIds: z.array(z.string().uuid()).min(1).max(50000),
  // The Data Calling page's Delete: leads also in Leads are only removed from Data Calling.
  from: z.enum(["DATA_CALLING"]).optional()
});

export const bulkDeleteJobIdParamSchema = z.object({
  jobId: z.string().uuid()
});

// Backs both Data Calling's and the main CRM Leads page's bulk Assign/
// Reshuffle toolbar actions (see leads.service.ts's bulkReassignLeads) —
// same note requirement as single-lead reassign (reassignLeadSchema) — except
// an Admin's Reshuffle, which has no note (checked in the handler).
export const bulkReassignLeadsSchema = z.object({
  leadIds: z.array(z.string().uuid()).min(1).max(5000),
  newAgentId: z.string().uuid(),
  note: noteText.optional()
});

export const bulkReassignJobIdParamSchema = z.object({
  jobId: z.string().uuid()
});

// Backs the main CRM Leads page's bulk "Change Property" toolbar action —
// same note requirement as single-lead setLeadProperty when a note is
// given, and the same leadIds cap as bulk reassign.
export const bulkSetLeadPropertySchema = z.object({
  leadIds: z.array(z.string().uuid()).min(1).max(5000),
  propertyId: z.string().uuid().nullable(),
  kind: leadPropertyKind,
  // Optional only for an Admin's Reshuffle (checked in the handler).
  note: noteText.optional()
});

export const bulkSetPropertyJobIdParamSchema = z.object({
  jobId: z.string().uuid()
});

// Admin-only Leads page feature: paste or upload many phone numbers at
// once (a recruiter's list, a data-provider export, etc.) and see which
// ones match an existing lead. Raw strings, not pre-validated here — each
// one is normalized/matched server-side (leads.service.ts's
// searchLeadsByPhones) the same lenient way bulk-import rows are, so a
// stray "+91", space or dash doesn't make an otherwise-valid number
// falsely report as not found.
export const searchLeadsByPhonesSchema = z.object({
  phones: z.array(z.string()).min(1).max(2000),
  // Shows as a real filter on the Leads table (not a popup list) — paged
  // the same way the normal GET /leads is, just sliced from the already-
  // bounded (<=2000) match set in memory rather than a second SQL query.
  page: z.number().int().positive().optional(),
  pageSize: z.number().int().positive().max(200).optional()
});

// Bulk upload rows are deliberately NOT phone-regex-validated here the way
// createLeadSchema is — an admin's Excel sheet is messy (formatting,
// +91 prefixes, stray spaces), so invalid rows are normalized/validated
// per-row in the service layer and skipped with a reason instead of
// rejecting the whole batch over one bad row.
export const bulkImportLeadsSchema = z
  .object({
    // Data Calling's own free-text batch label — optional here since the
    // main CRM Leads page's bulk upload (see `source` below) has no
    // equivalent concept; Data Calling's client always sends one.
    subSource: z.string().trim().max(200).optional(),
    // Lets a caller other than Data Calling tag its batch with a real lead
    // channel (e.g. "Meta Ads") instead of defaulting to "Bulk Upload" —
    // see leads.service.ts's bulkImportLeads. "Bulk Upload" is also the
    // literal every SLA/excludeBulkUpload check keys off (see
    // buildLeadWhereClause), so a real source here is what keeps these
    // leads out of Data Calling and inside the normal CRM Leads pipeline.
    source: z.string().trim().min(1).max(200).optional(),
    // When a row's phone matches a previously-deleted (archived) lead:
    // true re-attaches that lead's old notes/call history onto the new
    // row; omitted/false just creates it fresh, same as any other row.
    // One batch-level choice, not per-row — see leads.service.ts's
    // bulkImportLeads and the new precheck endpoint below.
    restoreArchivedMatches: z.boolean().optional(),
    assignmentMode: z.enum(["PROPERTY", "AGENT"]),
    propertyId: z.string().uuid().optional(),
    // Data Calling's own property tag for the whole batch (migration 055) —
    // only stored, never used to pick agents.
    dataCallingPropertyId: z.string().uuid().optional(),
    // Agent mode round-robins rows evenly across every selected agent (see
    // leads.service.ts's bulkImportLeads) rather than dumping the whole
    // batch on one person.
    agentIds: z.array(z.string().uuid()).optional(),
    leads: z
      .array(
        z.object({
          name: z.string().max(200).optional().default(""),
          phone: z.string().max(30).optional().default(""),
          email: z.string().trim().max(254).optional().default("")
        })
      )
      .min(1, "At least one lead row is required")
      // Real batches run to 100k+ rows — bulkImportLeads processes these in
      // chunked bulk inserts (see leads.repository's createBulkLeadsChunk),
      // not one row at a time, so this ceiling is a sanity bound against a
      // malformed/absurd request, not a real throughput limit.
      .max(200_000, "A single upload is limited to 200,000 rows")
  })
  // Every Data Calling lead needs a sub-source (an upload without a real
  // `source` is a Data Calling one).
  .refine(d => !!d.source || !!d.subSource, {
    message: "Sub-source is required for Data Calling leads",
    path: ["subSource"]
  })
  .refine(d => d.assignmentMode !== "PROPERTY" || !!d.propertyId || (!!d.subSource && !!d.dataCallingPropertyId), {
    message: "propertyId is required for Property assignment mode",
    path: ["propertyId"]
  })
  .refine(d => d.assignmentMode !== "AGENT" || (!!d.agentIds && d.agentIds.length > 0), {
    message: "At least one agentId is required for Agent assignment mode",
    path: ["agentIds"]
  })
  // A Data Calling upload (the only one with a subSource) only ever uses
  // Data Calling properties — in Property mode its dataCallingPropertyId's
  // own team takes the rows — never a main (Leads) property.
  .refine(d => !d.subSource || !d.propertyId, {
    message: "Data Calling uploads use a Data Calling property",
    path: ["propertyId"]
  });

// Run before the real bulk-import request — tells the caller how many rows
// match an existing active lead (informational, today's duplicate-skip
// behavior is unchanged) and how many match a previously-deleted
// (archived) one, so the UI can ask once, batch-level, whether to restore
// those rows' old history before committing to the real import.
export const bulkImportPrecheckSchema = z.object({
  leads: z
    .array(
      z.object({
        name: z.string().max(200).optional().default(""),
        phone: z.string().max(30).optional().default("")
      })
    )
    .min(1, "At least one lead row is required")
    .max(200_000, "A single upload is limited to 200,000 rows")
});
