import { z } from "zod";
import { isViewOnly } from "../../config/viewOnlyAccess";
import { ANALYTICS_CARDS, PERF_METRICS, type AnalyticsScope } from "./dataCallingAnalytics";

// Data Calling Analytics requests (dataCallingAnalytics.routes.ts): who may ask, and what.

/** The people who have the Analytics tab: Admin, Marketing / HR, and sales managers. */
export function canSeeDataCallingAnalytics(user: { role: string; department: string | null; roleType: string | null }): boolean {
  return user.role === "ADMIN" || isViewOnly(user) || user.roleType === "MANAGER";
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD");
const list = (item: z.ZodTypeAny) =>
  z.preprocess(v => (v === undefined ? [] : Array.isArray(v) ? v : [v]), z.array(item).max(500));
const scopeSchema = z.object({
  dateFrom: day.optional(),
  dateTo: day.optional(),
  subSource: list(z.string().max(300))
});
export const analyticsQuerySchema = scopeSchema.extend({
  chartFrom: day.optional(),
  chartTo: day.optional()
});
export const analyticsLeadsQuerySchema = scopeSchema.extend({
  card: z.enum(ANALYTICS_CARDS).optional(),
  by: z.enum(["salesperson", "source"]).optional(),
  name: z.string().min(1).max(300).optional(),
  metric: z.enum(PERF_METRICS).optional(),
  agent: z.string().min(1).max(300).optional(),
  search: z.string().max(200).default(""),
  callResult: list(z.string().max(100)),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(10)
}).refine(q => (q.card ? !q.by && !q.name && !q.metric : !!(q.by && q.name && q.metric)), "Pick a card, or a Performance row and number");

export type ScopeQuery = z.infer<typeof scopeSchema>;
export const scopeOf = (q: ScopeQuery): AnalyticsScope => ({
  range: q.dateFrom || q.dateTo ? { start: q.dateFrom ?? "0000-01-01", end: q.dateTo ?? "9999-12-31" } : undefined,
  subSources: q.subSource as string[]
});
