import { Router } from "express";
import { requireAuth, requireRole, requireAdminOrManager, requireReassignAccess, blockViewOnlyWrites } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { asyncHandler } from "../../utils/asyncHandler";
import {
  bulkDeleteJobIdParamSchema,
  bulkDeleteLeadsSchema,
  bulkImportJobIdParamSchema,
  bulkImportLeadsSchema,
  bulkImportPrecheckSchema,
  bulkReassignJobIdParamSchema,
  bulkReassignLeadsSchema,
  bulkSetLeadPropertySchema,
  bulkSetPropertyJobIdParamSchema,
  createLeadSchema,
  searchLeadsByPhonesSchema,
  distinctCampaignsQuerySchema,
  editLeadSchema,
  exportLeadsBodySchema,
  exportLeadsQuerySchema,
  leadAnalyticsStatsQuerySchema,
  leadIdParamSchema,
  leadStatsQuerySchema,
  leadBreakdownQuerySchema,
  leadPageCountsQuerySchema,
  listLeadsQuerySchema,
  leadFiltersOnlyQuerySchema,
  leadIdsQuerySchema,
  managerReportStatsQuerySchema,
  reassignLeadSchema,
  updateCallStatusSchema,
  updateLeadNoteSchema,
  setLeadPropertySchema,
  updateLeadStatusSchema
} from "./leads.schema";
import {
  bulkDeleteLeadsHandler,
  bulkImportLeadsHandler,
  bulkImportPrecheckHandler,
  bulkReassignLeadsHandler,
  bulkSetLeadPropertyHandler,
  createLeadHandler,
  deleteLeadHandler,
  editLeadHandler,
  exportLeadsHandler,
  fixSheetLeadTimestampsHandler,
  getAgentReportStatsHandler,
  getBulkDeleteStatusHandler,
  getBulkImportStatusHandler,
  getBulkReassignStatusHandler,
  getBulkSetPropertyStatusHandler,
  getDistinctCampaignsHandler,
  getLeadAnalyticsStatsHandler,
  getLeadAnalyticsPropertyStatsHandler,
  getRnrCallAveragesHandler,
  getLeadHandler,
  getLeadStatsHandler,
  getLeadBreakdownHandler,
  getLeadPageCountsHandler,
  getManagerReportStatsHandler,
  listLeadsHandler,
  reassignLeadHandler,
  updateCallStatusHandler,
  updateLeadNoteHandler,
  setLeadPropertyHandler,
  reassignUnassignedSheetLeadsHandler,
  searchLeadsByPhonesHandler,
  updateLeadStatusHandler,
  verifyLeadKycHandler,
  listLeadIdsHandler,
  dataCallingFilterOptionsHandler
} from "./leads.controller";

export const leadsRouter = Router();

// Agents work the leads they're given; only admins, Marketing and managers move
// leads between people (managers within their own team — see leads.service.ts).
// Both come before the view-only block because Marketing may do these two and
// nothing else. "bulk-reassign" backs the Assign/Reshuffle toolbar actions of
// the Leads and Data Calling pages.
leadsRouter.patch(
  "/:id/reassign",
  requireAuth,
  requireReassignAccess,
  validate({ params: leadIdParamSchema, body: reassignLeadSchema }),
  asyncHandler(reassignLeadHandler)
);
leadsRouter.post(
  "/bulk-reassign",
  requireAuth,
  requireReassignAccess,
  validate({ body: bulkReassignLeadsSchema }),
  asyncHandler(bulkReassignLeadsHandler)
);

// Marketing and HR change nothing from here on.
leadsRouter.use(requireAuth, blockViewOnlyWrites);

leadsRouter.get("/", validate({ query: listLeadsQuerySchema }), asyncHandler(listLeadsHandler));
// Data Calling page (both before "/:id"): Delete All's ids (admins only, the
// only ones who can delete) and the filter choices, same scoping as the list.
leadsRouter.get("/ids", requireRole("ADMIN"), validate({ query: leadIdsQuerySchema }), asyncHandler(listLeadIdsHandler));
leadsRouter.get("/data-calling/options", validate({ query: leadFiltersOnlyQuerySchema }), asyncHandler(dataCallingFilterOptionsHandler));
// Admin CRM Leads tab's 7 stat cards (Total/New/RNR/Call Backs/Follow Ups/
// Site Visit Scheduled/Site Visit Done) as one lightweight grouped aggregate
// — registered before "/:id" so "stats" is never swallowed as a lead id.
// Same auth/scoping as the list endpoint above (no extra requireRole):
// leadsService.getLeadStats applies the same sales-member -> own-leads-only
// scoping as listLeads, just not a role gate beyond being logged in.
leadsRouter.get("/stats", validate({ query: leadStatsQuerySchema }), asyncHandler(getLeadStatsHandler));
// Marketing Dashboard's cards, line graph and pie chart. Same scoping as /stats.
leadsRouter.get("/breakdown", validate({ query: leadBreakdownQuerySchema }), asyncHandler(getLeadBreakdownHandler));
// Settings, Connected Apps, Properties, RNR Analysis and the CRM Dashboard chart names:
// counted over the caller's own Leads-page leads, same scoping as the list (leadPageCounts.ts).
leadsRouter.get("/page-counts", validate({ query: leadPageCountsQuerySchema }), asyncHandler(getLeadPageCountsHandler));
// Leads Analytics tab's per-agent breakdown (LeadDashboard.tsx) — same
// no-extra-role-gate reasoning as /stats above; a Member calling this
// directly just gets their own single-row self-scoped result.
leadsRouter.get("/analytics-stats", validate({ query: leadAnalyticsStatsQuerySchema }), asyncHandler(getLeadAnalyticsStatsHandler));
leadsRouter.get("/analytics-stats-by-property", validate({ query: leadAnalyticsStatsQuerySchema }), asyncHandler(getLeadAnalyticsPropertyStatsHandler));
leadsRouter.get("/rnr-call-averages", validate({ query: leadAnalyticsStatsQuerySchema }), asyncHandler(getRnrCallAveragesHandler));
// Agent report's 4 funnel KPI cards + booking value/count (AgentReports.tsx)
// for the one agent named in ?assignedAgentId — reuses leadStatsQuerySchema
// (same filter shape as /stats) since this only ever needs assignedAgentId/
// dateFrom/dateTo of it. Same no-extra-role-gate reasoning as /stats: a
// Member/Manager requesting another agent's id gets zero rows back, not
// that agent's data (scopeForCaller's AND-only boundary).
leadsRouter.get("/report-stats", validate({ query: leadStatsQuerySchema }), asyncHandler(getAgentReportStatsHandler));
// Manager report's per-agent rollup (ManagerReports.tsx) — same no-extra-
// role-gate reasoning as the others above; a Manager's call naturally
// returns exactly themself + direct reports via scopeForCaller.
leadsRouter.get("/manager-report-stats", validate({ query: managerReportStatsQuerySchema }), asyncHandler(getManagerReportStatsHandler));
// LeadDrillDownPanel's Campaign filter dropdown — distinct campaign names
// for the caller's own scope, same no-extra-role-gate reasoning as above.
leadsRouter.get("/campaigns", validate({ query: distinctCampaignsQuerySchema }), asyncHandler(getDistinctCampaignsHandler));
// Admin-only: paste/upload many phone numbers at once, see which already
// exist as leads and which don't (leads.service.ts's searchLeadsByPhones).
// Not paginated — returns every match in one response.
leadsRouter.post(
  "/search-by-phones",
  requireRole("ADMIN"),
  validate({ body: searchLeadsByPhonesSchema }),
  asyncHandler(searchLeadsByPhonesHandler)
);
// Leads page → Download: Managers only (checked in leadExport.ts), with a
// mandatory reason; every export is logged and emailed to Tech and Sanjeev.
leadsRouter.post(
  "/export",
  validate({ query: exportLeadsQuerySchema, body: exportLeadsBodySchema }),
  asyncHandler(exportLeadsHandler)
);
leadsRouter.get("/:id", validate({ params: leadIdParamSchema }), asyncHandler(getLeadHandler));
// Uploading leads (single entry or Data Calling's bulk Excel) is for admins
// and managers only — agents work leads, they don't add them. Managers can
// only hand them to their own team (checked in leads.service.ts).
leadsRouter.post("/", requireAdminOrManager("upload leads"), validate({ body: createLeadSchema }), asyncHandler(createLeadHandler));
leadsRouter.post(
  "/bulk-import",
  requireAdminOrManager("upload leads"),
  validate({ body: bulkImportLeadsSchema }),
  asyncHandler(bulkImportLeadsHandler)
);
// Run before the above — tells the upload modal how many rows match a
// previously-deleted lead, so it can ask once (batch-level) whether to
// restore their archived history before the real import commits.
leadsRouter.post(
  "/bulk-import/precheck",
  requireAdminOrManager("upload leads"),
  validate({ body: bulkImportPrecheckSchema }),
  asyncHandler(bulkImportPrecheckHandler)
);
// Polled by the upload modal after the above returns a jobId — ADMIN-only,
// same as the upload itself, since a job's output (names/phones) is the
// same data the upload was already gated on.
leadsRouter.get(
  "/bulk-import/:jobId/status",
  requireRole("ADMIN"),
  validate({ params: bulkImportJobIdParamSchema }),
  asyncHandler(getBulkImportStatusHandler)
);
// Bulk counterpart to DELETE /:id — ADMIN-only, same archive-then-delete per lead.
leadsRouter.post(
  "/bulk-delete",
  requireRole("ADMIN"),
  validate({ body: bulkDeleteLeadsSchema }),
  asyncHandler(bulkDeleteLeadsHandler)
);
leadsRouter.get(
  "/bulk-delete/:jobId/status",
  requireRole("ADMIN"),
  validate({ params: bulkDeleteJobIdParamSchema }),
  asyncHandler(getBulkDeleteStatusHandler)
);
leadsRouter.get(
  "/bulk-reassign/:jobId/status",
  validate({ params: bulkReassignJobIdParamSchema }),
  asyncHandler(getBulkReassignStatusHandler)
);
// Bulk "change leads' property" — Admin and Manager at the route level
// (matches the single-lead PATCH /:id/property below); the finer-grained
// per-manager Access Control toggle is checked inside the handler before
// queueing (assertBulkPropertyChangeAllowed), same pre-queue-check shape
// as bulk-import's own Manager-access gate.
leadsRouter.post(
  "/bulk-set-property",
  requireAdminOrManager("change leads' property"),
  validate({ body: bulkSetLeadPropertySchema }),
  asyncHandler(bulkSetLeadPropertyHandler)
);
leadsRouter.get(
  "/bulk-set-property/:jobId/status",
  requireAdminOrManager("change leads' property"),
  validate({ params: bulkSetPropertyJobIdParamSchema }),
  asyncHandler(getBulkSetPropertyStatusHandler)
);
leadsRouter.patch(
  "/:id/status",
  validate({ params: leadIdParamSchema, body: updateLeadStatusSchema }),
  asyncHandler(updateLeadStatusHandler)
);
// Data Calling's own, independent field (migration 030) — separate from
// the Lead Status transition matrix above, same ownership rule (owner,
// their manager, or admin) enforced inside updateCallStatus itself.
leadsRouter.patch(
  "/:id/call-status",
  validate({ params: leadIdParamSchema, body: updateCallStatusSchema }),
  asyncHandler(updateCallStatusHandler)
);
leadsRouter.patch(
  "/:id",
  validate({ params: leadIdParamSchema, body: editLeadSchema }),
  asyncHandler(editLeadHandler)
);
// Owner, their manager or an admin (enforced in leads.service.ts).
leadsRouter.patch(
  "/:id/notes",
  validate({ params: leadIdParamSchema, body: updateLeadNoteSchema }),
  asyncHandler(updateLeadNoteHandler)
);
// Linking a lead to a property (or changing / clearing it) — admins and
// managers only; logged in Activity History (leads.service.ts).
leadsRouter.patch(
  "/:id/property",
  requireAdminOrManager("change a lead's property"),
  validate({ params: leadIdParamSchema, body: setLeadPropertySchema }),
  asyncHandler(setLeadPropertyHandler)
);
leadsRouter.delete(
  "/:id",
  requireRole("ADMIN"),
  validate({ params: leadIdParamSchema }),
  asyncHandler(deleteLeadHandler)
);
// Maintenance action for the Google Ads sheet import (see modules/sheet-import):
// re-checks every sheet-imported lead that fell back to an admin because its
// property didn't match/had no team configured yet, and moves it to a real
// agent now that that's been fixed. Safe to call more than once — a lead
// that still doesn't resolve to a real agent is left untouched.
leadsRouter.post(
  "/reassign-sheet-fallback",
  requireRole("ADMIN"),
  asyncHandler(reassignUnassignedSheetLeadsHandler)
);
// Maintenance action for the Google Ads sheet import: created_at used to
// default to whenever the sync ran rather than the sheet's own Timestamp —
// this backfills the real date onto every lead imported before that was
// fixed, recovered from each lead's own import log entry. Safe to re-run —
// a lead whose created_at is already correct is left untouched.
leadsRouter.post(
  "/fix-sheet-lead-timestamps",
  requireRole("ADMIN"),
  asyncHandler(fixSheetLeadTimestampsHandler)
);
// KYC verification is restricted to ADMIN/FINANCE — matches the frontend's
// verifyKYC action, which only ever appears in the Finance module UI.
leadsRouter.patch(
  "/:id/kyc",
  requireRole("ADMIN", "FINANCE"),
  validate({ params: leadIdParamSchema }),
  asyncHandler(verifyLeadKycHandler)
);
