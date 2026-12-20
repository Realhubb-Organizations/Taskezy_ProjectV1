import { Router } from "express";
import type { z } from "zod";
import { requireAuth, requireRole } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { asyncHandler } from "../../utils/asyncHandler";
import { sendOk } from "../../utils/apiResponse";
import { ApiError } from "../../utils/ApiError";
import type { AccessTokenPayload } from "../../utils/tokens";
import { analyticsList, callResultLabel, chartDaysOf, computeAnalytics, filterAnalyticsList, type AnalyticsListPick } from "./dataCallingAnalytics";
import { analyticsLeadsQuerySchema, analyticsQuerySchema, canSeeDataCallingAnalytics, scopeOf } from "./dataCallingAnalytics.schema";
import { loadAnalyticsData } from "./dataCallingAnalyticsData";

// Data Calling page → Analytics tab, counted on the server (Step 5 of
// API_LOAD_REDUCTION_PLAN): the numbers, and the leads behind each one a page
// at a time. Only the people who have the tab: Admin, Marketing / HR, and sales managers.

export const dataCallingAnalyticsRouter = Router();
dataCallingAnalyticsRouter.use(requireAuth);
dataCallingAnalyticsRouter.use(requireRole("ADMIN", "AGENT"));

function requireAnalyticsTab(user: AccessTokenPayload): void {
  if (!canSeeDataCallingAnalytics(user)) throw ApiError.forbidden();
}

dataCallingAnalyticsRouter.get(
  "/data-calling/analytics",
  validate({ query: analyticsQuerySchema }),
  asyncHandler(async (req, res) => {
    requireAnalyticsTab(req.user!);
    const q = req.query as unknown as z.infer<typeof analyticsQuerySchema>;
    const { data, viewer } = await loadAnalyticsData(req.user!);
    sendOk(res, computeAnalytics(data, scopeOf(q), viewer, chartDaysOf(q.chartFrom, q.chartTo)));
  })
);

dataCallingAnalyticsRouter.get(
  "/data-calling/analytics/leads",
  validate({ query: analyticsLeadsQuerySchema }),
  asyncHandler(async (req, res) => {
    requireAnalyticsTab(req.user!);
    const q = req.query as unknown as z.infer<typeof analyticsLeadsQuerySchema>;
    const pick: AnalyticsListPick = q.card
      ? { card: q.card }
      : { by: q.by!, name: q.name!, metric: q.metric!, agent: q.agent };
    const { data } = await loadAnalyticsData(req.user!);
    const page = filterAnalyticsList(analyticsList(data, scopeOf(q), pick), q.search, q.callResult as string[], q.page, q.pageSize);
    sendOk(res, {
      ...page,
      rows: page.rows.map(l => ({
        id: l.id,
        name: l.name,
        phone: l.phone,
        callStatus: l.callStatus,
        callSubStatus: l.callSubStatus,
        callStatusAt: l.callStatusAt,
        callResult: callResultLabel(l),
        statusCode: l.statusCode,
        assignedAgent: l.agentName,
        assignedAgentId: l.agentId,
        deleted: l.deleted
      }))
    });
  })
);
