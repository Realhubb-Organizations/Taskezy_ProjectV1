import { Router } from "express";
import { BOOKING_VALUE_SQL, ON_LEADS_PAGE_SQL, QUALIFIED_LEAD_SQL, QUALIFIED_STATUS_CODES, RNR_NOT_PICKED_UP_SQL, RNR_PICKED_UP_SQL, UNQUALIFIED_LEAD_SQL, UNQUALIFIED_STATUS_CODES } from "../leads/qualifiedLeads";
import { z } from "zod";
import { requireAdminOrDepartment, requireAuth } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { asyncHandler } from "../../utils/asyncHandler";
import { sendOk } from "../../utils/apiResponse";
import { query } from "../../db/pool";
import { BUSINESS_TIMEZONE } from "../../utils/businessDate";
import { listAdLevelSpend as listMetaAdLevelSpend } from "../meta/meta.repository";
import { listAdLevelSpend as listGoogleAdLevelSpend } from "../google-ads/google-ads.repository";
import { triggerMetaAdSpendSyncNow } from "../../jobs/metaAdSpendSync";
import { triggerGoogleAdsSpendSyncNow } from "../../jobs/googleAdsSpendSync";
import { LEAD_SOURCE_BUCKET_SQL } from "../leads/leads.repository";
import { FOLLOWUP_EVER_MISSED_SQL, IS_SITE_VISIT_FOLLOWUP_SQL } from "../reports/siteVisitSql";
import { canViewCampaigns, requireCampaignAccessForCampaignFilter } from "../reports/campaignAccess";

export const adSpendRouter = Router();

adSpendRouter.use(requireAuth);
// Campaigns is for Admins and Marketing (see frontend/src/app/(app)/layout.tsx's
// checkUserAccess — Sales Member/Manager are deliberately excluded there).
// That was UI-only gating; this enforces the same boundary server-side so
// the data can't be reached by calling the API directly.
// HR gets only the read behind Reports → Marketing, which leaves campaign
// names out for anyone without campaign access.
const marketingOnly = requireAdminOrDepartment("MARKETING");
const marketingOrHr = requireAdminOrDepartment("MARKETING", "HR");
adSpendRouter.use((req, res, next) => (req.path === "/marketing-project-stats" ? marketingOrHr : marketingOnly)(req, res, next));

const campaignLeadStatsQuerySchema = z.object({
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dateFrom must be YYYY-MM-DD").optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dateTo must be YYYY-MM-DD").optional()
});

interface AdSpendRow { id: string; platform: string; account_name: string; spend_date: string; campaign_status: string | null }

// Every campaign-day row, oldest day first. The routes below filter or add up
// this same list rather than asking the database differently, so rows of one
// day keep the order the website has always seen them in (the database gives
// same-day rows in no fixed order otherwise).
// ponytail: reads every row (~2k on live) per call; move the date filter into SQL if this grows past ~100k.
async function listAdSpendRows(): Promise<AdSpendRow[]> {
  const { rows } = await query<AdSpendRow>(
    `SELECT a.id, a.platform, a.account_name, a.property_id, p.name AS property_name,
            a.spend_date, a.spend, a.leads_generated, a.impressions, a.clicks, COALESCE(mc.status, gc.status) AS campaign_status
     FROM ad_spend_records a
     LEFT JOIN properties p ON p.id = a.property_id
     LEFT JOIN meta_campaigns mc ON mc.id = a.meta_campaign_id
     LEFT JOIN google_ads_campaigns gc ON gc.id = a.google_campaign_id
     ORDER BY a.spend_date`
  );
  return rows;
}

// With dateFrom/dateTo only those days (both inclusive); without them every
// day, as the Beta app still asks for.
adSpendRouter.get(
  "/",
  validate({ query: campaignLeadStatsQuerySchema }),
  asyncHandler(async (req, res) => {
    const { dateFrom, dateTo } = req.query as unknown as { dateFrom?: string; dateTo?: string };
    const rows = await listAdSpendRows();
    sendOk(res, rows.filter(r => (!dateFrom || r.spend_date >= dateFrom) && (!dateTo || r.spend_date <= dateTo)));
  })
);

// One row per campaign name, worked out the way the website did from every
// row: platform and status from its first row, whether any row is Active, and
// its newest day. Replaces downloading every row just to know the campaigns.
adSpendRouter.get(
  "/campaigns",
  asyncHandler(async (_req, res) => {
    const byName = new Map<string, { account_name: string; platform: string; campaign_status: string | null; any_active: boolean; last_day: string }>();
    for (const r of await listAdSpendRows()) {
      const c = byName.get(r.account_name);
      if (!c) {
        byName.set(r.account_name, { account_name: r.account_name, platform: r.platform, campaign_status: r.campaign_status, any_active: r.campaign_status === "ACTIVE", last_day: r.spend_date });
      } else {
        c.any_active ||= r.campaign_status === "ACTIVE";
        if (r.spend_date > c.last_day) c.last_day = r.spend_date;
      }
    }
    sendOk(res, [...byName.values()]);
  })
);

/**
 * Real per-ad, per-day spend/leads with each row's real ad set/ad/creative
 * name attached — un-aggregated (one row per ad per day), same grain as
 * "/" above, for Campaign Deep Dive. Combines both platforms (each row
 * tagged platform: "META" | "GOOGLE") the same way "/" already unifies
 * Meta + Google campaign-level spend. The frontend applies its own Date
 * Range scoping to this the same way it already does for "/", rather than
 * this route pre-aggregating a range server-side.
 */
adSpendRouter.get(
  "/ad-level",
  asyncHandler(async (_req, res) => {
    const [metaRows, googleRows] = await Promise.all([listMetaAdLevelSpend(), listGoogleAdLevelSpend()]);
    sendOk(res, [...metaRows, ...googleRows]);
  })
);

// The same per-ad numbers already added up over all days: one row per ad
// instead of one per ad per day (Campaign Deep Dive only shows each ad's
// all-time total). Added in the same order the website added them, first
// seen first, so every rupee and CPL comes out exactly as before.
adSpendRouter.get(
  "/ad-level/totals",
  asyncHandler(async (_req, res) => {
    const [metaRows, googleRows] = await Promise.all([listMetaAdLevelSpend(), listGoogleAdLevelSpend()]);
    const byAd = new Map<string, { platform: string; ad_id: string; ad_name: string | null; creative_name: string | null; ad_type: string | null; ad_set_name: string; campaign_name: string; spend: number; leads_generated: number }>();
    for (const r of [...metaRows, ...googleRows]) {
      let ad = byAd.get(r.ad_id);
      if (!ad) {
        ad = {
          platform: r.platform, ad_id: r.ad_id, ad_name: r.ad_name,
          creative_name: "creative_name" in r ? r.creative_name : null, ad_type: "ad_type" in r ? r.ad_type : null,
          ad_set_name: r.ad_set_name, campaign_name: r.campaign_name, spend: 0, leads_generated: 0
        };
        byAd.set(r.ad_id, ad);
      }
      ad.spend += Number(r.spend);
      ad.leads_generated += r.leads_generated;
    }
    sendOk(res, [...byAd.values()]);
  })
);

// Mirrors frontend/src/lib/campaignBuilder.ts's QUALIFIED_LEAD_STATUSES/
// UNQUALIFIED_LEAD_STATUSES/SITE_VISIT_LEAD_STATUSES (DB codes, not the
// frontend's display labels) — must stay in lockstep with that file.
// The one qualified / unqualified rule (leads/qualifiedLeads.ts): these
// lists plus RNR picked up (qualified) / never picked up (unqualified).
const QUALIFIED_CODES = QUALIFIED_STATUS_CODES;
const UNQUALIFIED_CODES = UNQUALIFIED_STATUS_CODES;
const SITE_VISIT_CODES = ["SITE_VISIT_SCHEDULED", "SITE_VISIT_DONE"];

/**
 * Backend counterpart to campaignBuilder.ts's buildCampaignsList — just the
 * lead-derived numbers (totalLeads/qualifiedLeads/unqualifiedLeads/
 * siteVisit), keyed by campaign name, so the Campaigns page can stop
 * needing the full bulk-loaded leads array for these. Spend/impressions/
 * clicks/property/platform/status stay client-side, computed from
 * adSpendRecords exactly as before — that was never the bulk-array problem
 * this is solving.
 *
 * "Known campaigns" = every account_name with at least one ad_spend_records
 * row in [dateFrom, dateTo] (or ever, if both are omitted — "All Time").
 * totalLeads is the same "per real day, max(platform-reported,
 * real-synced-count), then sum" rule campaignBuilder.ts uses, computed here
 * as a day-by-day join between ad_spend_records and leads (matched by
 * LOWER(COALESCE(campaign, source)) = LOWER(account_name), same
 * case-insensitive join the frontend always used) so a day with a synced
 * lead but no ad-spend row that day (or vice versa) is still counted, not
 * silently dropped by whichever side happens to be missing it.
 * Qualified/unqualified/siteVisit count the same leads totalLeads does
 * (created inside [dateFrom, dateTo]), by their current status. They used
 * to ignore the date range, which let Qualified + Unqualified exceed Total.
 */
adSpendRouter.get(
  "/campaign-lead-stats",
  validate({ query: campaignLeadStatsQuerySchema }),
  asyncHandler(async (req, res) => {
    const { dateFrom, dateTo } = req.query as unknown as { dateFrom?: string; dateTo?: string };
    const { rows } = await query<{
      campaign_name: string;
      total_leads: number;
      qualified: number;
      unqualified: number;
      site_visits: number;
    }>(
      `WITH platform_daily AS (
         SELECT a.account_name AS campaign_name, a.spend_date AS day, SUM(a.leads_generated) AS platform_leads
         FROM ad_spend_records a
         WHERE ($1::date IS NULL OR a.spend_date >= $1::date)
           AND ($2::date IS NULL OR a.spend_date <= $2::date)
         GROUP BY a.account_name, a.spend_date
       ),
       known_campaigns AS (
         SELECT DISTINCT campaign_name FROM platform_daily
       ),
       synced_daily AS (
         SELECT k.campaign_name, (l.created_at AT TIME ZONE $3)::date AS day, count(*) AS synced_leads
         FROM leads l
         JOIN known_campaigns k ON LOWER(COALESCE(l.campaign, l.source)) = LOWER(k.campaign_name)
         WHERE ($1::date IS NULL OR (l.created_at AT TIME ZONE $3)::date >= $1::date)
           AND ($2::date IS NULL OR (l.created_at AT TIME ZONE $3)::date <= $2::date)
         GROUP BY k.campaign_name, (l.created_at AT TIME ZONE $3)::date
       ),
       daily_union AS (
         SELECT p.campaign_name, p.day, GREATEST(p.platform_leads, COALESCE(s.synced_leads, 0)) AS day_total
         FROM platform_daily p
         LEFT JOIN synced_daily s ON s.campaign_name = p.campaign_name AND s.day = p.day
         UNION ALL
         SELECT s.campaign_name, s.day, s.synced_leads AS day_total
         FROM synced_daily s
         WHERE NOT EXISTS (
           SELECT 1 FROM platform_daily p WHERE p.campaign_name = s.campaign_name AND p.day = s.day
         )
       ),
       totals AS (
         SELECT campaign_name, SUM(day_total) AS total_leads FROM daily_union GROUP BY campaign_name
       ),
       snapshot AS (
         SELECT k.campaign_name,
                count(*) FILTER (WHERE l.status_code = ANY($4::text[]) OR ${RNR_PICKED_UP_SQL("l")}) AS qualified,
                count(*) FILTER (WHERE l.status_code = ANY($5::text[]) OR ${RNR_NOT_PICKED_UP_SQL("l")}) AS unqualified,
                count(*) FILTER (WHERE l.status_code = ANY($6::text[])) AS site_visits
         FROM leads l
         JOIN known_campaigns k ON LOWER(COALESCE(l.campaign, l.source)) = LOWER(k.campaign_name)
         -- Same Date Range as total_leads, so Total >= Qualified + Unqualified.
         WHERE ($1::date IS NULL OR (l.created_at AT TIME ZONE $3)::date >= $1::date)
           AND ($2::date IS NULL OR (l.created_at AT TIME ZONE $3)::date <= $2::date)
         GROUP BY k.campaign_name
       )
       SELECT k.campaign_name,
              COALESCE(t.total_leads, 0)::int AS total_leads,
              COALESCE(sn.qualified, 0)::int AS qualified,
              COALESCE(sn.unqualified, 0)::int AS unqualified,
              COALESCE(sn.site_visits, 0)::int AS site_visits
       FROM known_campaigns k
       LEFT JOIN totals t ON t.campaign_name = k.campaign_name
       LEFT JOIN snapshot sn ON sn.campaign_name = k.campaign_name`,
      [dateFrom ?? null, dateTo ?? null, BUSINESS_TIMEZONE, QUALIFIED_CODES, UNQUALIFIED_CODES, SITE_VISIT_CODES]
    );
    sendOk(res, rows.map(r => ({
      campaign: r.campaign_name,
      totalLeads: r.total_leads,
      qualifiedLeads: r.qualified,
      unqualifiedLeads: r.unqualified,
      siteVisit: r.site_visits
    })));
  })
);

/**
 * Per (campaign, day) rows — spend + lead counts by category, plus each
 * campaign's current Active/Inactive status — backs the Campaigns page's
 * Analytics trend chart, its Type/Status breakdown card, and the "Active
 * Campaigns" stat card + drill-down (none of those have any other server
 * source for "this lead's campaign is currently Active"). Bounded by
 * TIME × campaign-count, not lead-count, so unlike a per-lead drill-down
 * this doesn't need row-level pagination — it feeds a chart/card, not a
 * table users page through. FULL OUTER JOIN so a day with leads but no
 * ad-spend row (or vice versa) still shows up, same reasoning
 * campaign-lead-stats' daily_union already uses.
 */
adSpendRouter.get(
  "/campaign-daily-stats",
  validate({ query: campaignLeadStatsQuerySchema }),
  asyncHandler(async (req, res) => {
    const { dateFrom, dateTo } = req.query as unknown as { dateFrom?: string; dateTo?: string };
    const { rows } = await query<{
      campaign_name: string; day: string; spend: string;
      total_leads: string; qualified_leads: string; site_visit_leads: string;
      follow_up_leads: string; call_back_leads: string; campaign_status: string | null;
    }>(
      `WITH platform_daily AS (
         SELECT a.account_name AS campaign_name, a.spend_date AS day, SUM(a.spend) AS spend, SUM(a.leads_generated) AS platform_leads
         FROM ad_spend_records a
         WHERE ($1::date IS NULL OR a.spend_date >= $1::date)
           AND ($2::date IS NULL OR a.spend_date <= $2::date)
         GROUP BY a.account_name, a.spend_date
       ),
       known_campaigns AS (
         SELECT DISTINCT campaign_name FROM platform_daily
       ),
       campaign_status AS (
         SELECT a.account_name AS campaign_name, MAX(COALESCE(mc.status, gc.status)) AS status
         FROM ad_spend_records a
         LEFT JOIN meta_campaigns mc ON mc.id = a.meta_campaign_id
         LEFT JOIN google_ads_campaigns gc ON gc.id = a.google_campaign_id
         GROUP BY a.account_name
       ),
       leads_daily AS (
         SELECT k.campaign_name, (l.created_at AT TIME ZONE $3)::date AS day,
                count(*) AS total,
                count(*) FILTER (WHERE l.status_code = ANY($4::text[]) OR ${RNR_PICKED_UP_SQL("l")}) AS qualified,
                count(*) FILTER (WHERE l.status_code = ANY($5::text[])) AS site_visit,
                count(*) FILTER (WHERE l.status_code = 'FOLLOWUP') AS follow_up,
                count(*) FILTER (WHERE l.status_code = 'CALL_BACK') AS call_back
         FROM leads l
         JOIN known_campaigns k ON LOWER(COALESCE(l.campaign, l.source)) = LOWER(k.campaign_name)
         WHERE ($1::date IS NULL OR (l.created_at AT TIME ZONE $3)::date >= $1::date)
           AND ($2::date IS NULL OR (l.created_at AT TIME ZONE $3)::date <= $2::date)
         GROUP BY k.campaign_name, (l.created_at AT TIME ZONE $3)::date
       )
       SELECT COALESCE(p.campaign_name, ld.campaign_name) AS campaign_name,
              COALESCE(p.day, ld.day) AS day,
              COALESCE(p.spend, 0) AS spend,
              COALESCE(ld.total, 0) AS total_leads,
              COALESCE(ld.qualified, 0) AS qualified_leads,
              COALESCE(ld.site_visit, 0) AS site_visit_leads,
              COALESCE(ld.follow_up, 0) AS follow_up_leads,
              COALESCE(ld.call_back, 0) AS call_back_leads,
              cs.status AS campaign_status
       FROM platform_daily p
       FULL OUTER JOIN leads_daily ld ON ld.campaign_name = p.campaign_name AND ld.day = p.day
       LEFT JOIN campaign_status cs ON cs.campaign_name = COALESCE(p.campaign_name, ld.campaign_name)
       ORDER BY day`,
      [dateFrom ?? null, dateTo ?? null, BUSINESS_TIMEZONE, QUALIFIED_CODES, SITE_VISIT_CODES]
    );
    sendOk(res, rows.map(r => ({
      campaign: r.campaign_name,
      day: r.day,
      spend: Number(r.spend),
      totalLeads: Number(r.total_leads),
      qualifiedLeads: Number(r.qualified_leads),
      siteVisitLeads: Number(r.site_visit_leads),
      followUpLeads: Number(r.follow_up_leads),
      callBackLeads: Number(r.call_back_leads),
      campaignStatus: r.campaign_status === "INACTIVE" ? "Stopped" : r.campaign_status === "ACTIVE" ? "Active" : null
    })));
  })
);

const campaignStatusBreakdownQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(500).default(10),
  // Required, not optional — unlike campaign-lead-stats' "All Time" default,
  // ad_spend_records has no retention/pruning job and grows forever (one row
  // per active campaign per day, synced every 6h), so an unbounded fetch
  // here is not safe. The frontend is responsible for always sending a real
  // range (e.g. defaulting to the last 12 months instead of offering "All
  // Time" on this one tab) rather than this endpoint silently truncating.
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dateFrom must be YYYY-MM-DD"),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dateTo must be YYYY-MM-DD"),
  campaign: z.union([z.string(), z.array(z.string())]).optional().transform(v => v === undefined ? undefined : (Array.isArray(v) ? v : [v]))
});

/**
 * Campaigns page's "Status" tab — one row per real (campaign, day)
 * ad_spend_records row, broken out by real Lead pipeline status (matched by
 * exact campaign+day, same join campaign-lead-stats uses elsewhere) — real
 * server pagination, since this table's CSV export used to pull the whole
 * all-time history every time (see campaignStatusBreakdownQuerySchema's
 * comment on why a date range is mandatory here specifically).
 */
adSpendRouter.get(
  "/campaign-status-breakdown",
  validate({ query: campaignStatusBreakdownQuerySchema }),
  asyncHandler(async (req, res) => {
    const { page, pageSize, dateFrom, dateTo, campaign } = req.query as unknown as {
      page: number; pageSize: number; dateFrom: string; dateTo: string; campaign?: string[];
    };
    const conditions = [`a.spend_date >= $1::date`, `a.spend_date <= $2::date`];
    const params: unknown[] = [dateFrom, dateTo];
    if (campaign && campaign.length > 0) {
      params.push(campaign);
      conditions.push(`a.account_name = ANY($${params.length}::text[])`);
    }
    const whereClause = `WHERE ${conditions.join(" AND ")}`;

    const countResult = await query<{ count: string }>(`SELECT count(*) FROM ad_spend_records a ${whereClause}`, params);

    params.push(BUSINESS_TIMEZONE);
    const tzParam = params.length;
    params.push(SITE_VISIT_CODES);
    const siteVisitParam = params.length;
    params.push(pageSize, (page - 1) * pageSize);
    const { rows } = await query<{
      id: string; date: string; campaign: string; platform: string; total_leads: number;
      new_lead: string; call_back: string; follow_ups: string; site_visits: string;
      eoi: string; booked: string; dead: string; rnr: string; low_budget: string;
    }>(
      `SELECT a.id, a.spend_date AS date, a.account_name AS campaign, a.platform, a.leads_generated AS total_leads,
              count(*) FILTER (WHERE l.status_code IN ('NEW_LEAD', 'UNASSIGNED')) AS new_lead,
              count(*) FILTER (WHERE l.status_code = 'CALL_BACK') AS call_back,
              count(*) FILTER (WHERE l.status_code = 'FOLLOWUP') AS follow_ups,
              count(*) FILTER (WHERE l.status_code = ANY($${siteVisitParam}::text[])) AS site_visits,
              count(*) FILTER (WHERE l.status_code = 'EOI') AS eoi,
              count(*) FILTER (WHERE l.status_code = 'BOOKED') AS booked,
              count(*) FILTER (WHERE l.status_code = 'DEAD_LEAD') AS dead,
              count(*) FILTER (WHERE l.status_code = 'RNR') AS rnr,
              count(*) FILTER (WHERE l.status_code = 'LOW_BUDGET') AS low_budget
       FROM ad_spend_records a
       LEFT JOIN leads l ON LOWER(COALESCE(l.campaign, l.source)) = LOWER(a.account_name)
                         AND (l.created_at AT TIME ZONE $${tzParam})::date = a.spend_date
       ${whereClause}
       GROUP BY a.id, a.spend_date, a.account_name, a.platform, a.leads_generated
       ORDER BY a.spend_date DESC
       LIMIT $${siteVisitParam + 1} OFFSET $${siteVisitParam + 2}`,
      params
    );

    const totalCount = Number(countResult.rows[0]?.count ?? 0);
    sendOk(res, {
      rows: rows.map(r => ({
        id: r.id,
        date: r.date,
        campaign: r.campaign,
        platform: r.platform,
        totalLeads: r.total_leads,
        newLead: Number(r.new_lead),
        callBack: Number(r.call_back),
        followUps: Number(r.follow_ups),
        siteVisits: Number(r.site_visits),
        eoi: Number(r.eoi),
        booked: Number(r.booked),
        dead: Number(r.dead),
        rnr: Number(r.rnr),
        lowBudget: Number(r.low_budget)
      })),
      page,
      pageSize,
      totalCount,
      totalPages: Math.max(1, Math.ceil(totalCount / pageSize))
    });
  })
);

/**
 * Per-ad (leads.meta_ad_id, joined directly onto meta_ads.id — no
 * intermediate table) qualified/synced lead counts, for Campaign Deep
 * Dive's per-ad-set numbers. Deliberately all-time, no date param — same
 * as the frontend's existing behavior for this one number, bounded by ad
 * count (dozens), not lead or day count, so no pagination risk here either.
 * Google leads carry no per-lead ad attribution, so this is Meta-only —
 * the frontend already treats a missing ad id here as zero, same as every
 * other sparse server lookup this session (byCampaign/byProperty, etc.).
 */
adSpendRouter.get(
  "/ad-level-lead-stats",
  asyncHandler(async (_req, res) => {
    const { rows } = await query<{ ad_id: string; qualified_leads: string; synced_leads: string }>(
      `SELECT l.meta_ad_id AS ad_id,
              count(*) FILTER (WHERE l.status_code = ANY($1::text[]) OR ${RNR_PICKED_UP_SQL("l")}) AS qualified_leads,
              count(*) AS synced_leads
       FROM leads l
       WHERE l.meta_ad_id IS NOT NULL
       GROUP BY l.meta_ad_id`,
      [QUALIFIED_CODES]
    );
    sendOk(res, rows.map(r => ({
      adId: r.ad_id,
      qualifiedLeads: Number(r.qualified_leads),
      syncedLeads: Number(r.synced_leads)
    })));
  })
);

// Mirrors frontend/src/lib/reportMetrics.ts's BUYER_STATUSES/
// NON_BUYER_STATUSES/VISIT_OR_MEETING_STATUSES (DB codes, not display
// labels) — BUYER_CODES is the same set leads.service.ts's
// REPORT_QUALIFIED_CODES already uses for the Agent/Manager reports;
// NON_BUYER_CODES is its own, wider set (also includes Low Budget and
// Cancelled, unlike campaign-lead-stats' UNQUALIFIED_CODES above). Must
// stay in lockstep with reportMetrics.ts if either list ever changes.
// Qualified / unqualified now follow the one rule (leads/qualifiedLeads.ts):
// BUYER = qualified statuses (+ RNR picked up), NON_BUYER = unqualified
// statuses + Cancelled (+ RNR never picked up).
const BUYER_CODES = QUALIFIED_STATUS_CODES;
const NON_BUYER_CODES = [...UNQUALIFIED_STATUS_CODES, "CANCELLED"];
const VISIT_CODES = ["SITE_VISIT_SCHEDULED", "SITE_VISIT_DONE"];

// ── Marketing Reports (Reports → Marketing tab) ─────────────────────────
// KPI cards + the Project-wise Lead Report, all under the same filters:
// date range, campaigns, properties, team (agents), source (Meta / Google /
// Data). Leads are the CRM's own leads (created in range); spend is ad spend
// in range for the same campaigns/properties/platforms — team doesn't apply
// to spend (an ad has no agent).
const toArray = z.union([z.string(), z.array(z.string())])
  .optional()
  .transform(v => v === undefined ? undefined : (Array.isArray(v) ? v : [v]));
const uuidArray = z.union([z.string().uuid(), z.array(z.string().uuid())])
  .optional()
  .transform(v => v === undefined ? undefined : (Array.isArray(v) ? v : [v]));
const MARKETING_SOURCES = ["META", "GOOGLE", "DATA"] as const;

const marketingProjectStatsQuerySchema = z.object({
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dateFrom must be YYYY-MM-DD").optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dateTo must be YYYY-MM-DD").optional(),
  // Campaign names, matched case-insensitively against a lead's campaign
  // (falling back to its source) and an ad-spend row's account name.
  campaign: toArray,
  propertyId: uuidArray,
  // "true" = also leads/spend with no property (the "Not set" option).
  noProperty: z.enum(["true", "false"]).optional().transform(v => v === "true"),
  assignedAgentId: uuidArray,
  source: z.union([z.enum(MARKETING_SOURCES), z.array(z.enum(MARKETING_SOURCES))])
    .optional()
    .transform(v => v === undefined ? undefined : (Array.isArray(v) ? v : [v]))
});


adSpendRouter.get(
  "/marketing-project-stats",
  requireCampaignAccessForCampaignFilter,
  validate({ query: marketingProjectStatsQuerySchema }),
  asyncHandler(async (req, res) => {
    const { dateFrom, dateTo, campaign, propertyId, noProperty, assignedAgentId, source } = req.query as unknown as {
      dateFrom?: string; dateTo?: string; campaign?: string[]; propertyId?: string[]; noProperty?: boolean;
      assignedAgentId?: string[]; source?: (typeof MARKETING_SOURCES)[number][];
    };
    const campaigns = campaign?.length ? campaign.map(c => c.toLowerCase()) : null;
    const propertyIds = propertyId?.length ? propertyId : null;
    const propertyFilterOn = !!propertyIds || !!noProperty;
    const agentIds = assignedAgentId?.length ? assignedAgentId : null;
    const sources = source?.length ? source : null;
    // Ad spend only exists for Meta and Google — picking just "Data" means no spend.
    const spendPlatforms = sources ? sources.filter(s => s !== "DATA") : null;

    // Each query numbers its own parameters ($n), so only what it uses is sent.
    // noDate: skip the lead created-date bounds (site visits are dated by
    // when the visit is scheduled instead).
    const leadFilters = (from: number, opts: { noDate?: boolean } = {}) => {
      const n = (i: number) => `$${from + i}`;
      return {
        params: [opts.noDate ? null : dateFrom ?? null, opts.noDate ? null : dateTo ?? null, BUSINESS_TIMEZONE, campaigns, propertyFilterOn, propertyIds, !!noProperty, agentIds, sources],
        where: `(${n(0)}::date IS NULL OR (l.created_at AT TIME ZONE ${n(2)})::date >= ${n(0)}::date)
          AND (${n(1)}::date IS NULL OR (l.created_at AT TIME ZONE ${n(2)})::date <= ${n(1)}::date)
          AND (${n(3)}::text[] IS NULL OR LOWER(COALESCE(l.campaign, l.source)) = ANY(${n(3)}::text[]))
          AND (NOT ${n(4)}::boolean OR l.property_id = ANY(COALESCE(${n(5)}::uuid[], '{}')) OR (${n(6)}::boolean AND l.property_id IS NULL))
          AND (${n(7)}::uuid[] IS NULL OR l.assigned_agent_id = ANY(${n(7)}::uuid[]))
          -- Same leads as the Leads page: Data Calling ones only once Connected + Qualified,
          -- whichever source is picked ("Data" = those promoted ones).
          AND ${ON_LEADS_PAGE_SQL("l")}
          AND (${n(8)}::text[] IS NULL OR ${LEAD_SOURCE_BUCKET_SQL} = ANY(${n(8)}::text[]))`
      };
    };
    const spendFilters = (from: number) => {
      const n = (i: number) => `$${from + i}`;
      return {
        params: [dateFrom ?? null, dateTo ?? null, campaigns, propertyFilterOn, propertyIds, !!noProperty, spendPlatforms],
        // platform is the ad_platform enum on prod — compare as text.
        where: `(${n(0)}::date IS NULL OR a.spend_date >= ${n(0)}::date)
          AND (${n(1)}::date IS NULL OR a.spend_date <= ${n(1)}::date)
          AND (${n(2)}::text[] IS NULL OR LOWER(a.account_name) = ANY(${n(2)}::text[]))
          AND (NOT ${n(3)}::boolean OR a.property_id = ANY(COALESCE(${n(4)}::uuid[], '{}')) OR (${n(5)}::boolean AND a.property_id IS NULL))
          AND (${n(6)}::text[] IS NULL OR a.platform::text = ANY(${n(6)}::text[]))`
      };
    };

    const kpiLeads = leadFilters(2); // $1 = qualified codes
    const activeSpend = spendFilters(1);
    const projectLeads = leadFilters(2); // $1 = qualified codes
    const projectSpend = spendFilters(2 + projectLeads.params.length);
    // Site visits: $1/$2 = visit date range, then the lead filters (minus
    // created date) for the visits, then the full lead filters for statuses.
    const svLeads = leadFilters(3, { noDate: true });
    const statusLeads = leadFilters(3 + svLeads.params.length);

    const [kpiResult, campaignResult, projectResult, siteVisitResult] = await Promise.all([
      query<{ total: string; qualified: string; rnr: string; follow_ups: string; call_backs: string; site_visits: string }>(
        `SELECT count(*) AS total,
                count(*) FILTER (WHERE l.status_code = ANY($1::text[]) OR ${RNR_PICKED_UP_SQL("l")}) AS qualified,
                count(*) FILTER (WHERE l.status_code = 'RNR') AS rnr,
                count(*) FILTER (WHERE l.status_code = 'FOLLOWUP') AS follow_ups,
                count(*) FILTER (WHERE l.status_code = 'CALL_BACK') AS call_backs,
                count(*) FILTER (WHERE l.status_code IN ('SITE_VISIT_SCHEDULED', 'SITE_VISIT_DONE')) AS site_visits
         FROM leads l
         WHERE ${kpiLeads.where}`,
        [BUYER_CODES, ...kpiLeads.params]
      ),
      // Active = has spend in range and isn't marked INACTIVE on Meta/Google
      // (same rule as the Campaigns page's campaign list).
      query<{ account_name: string; platform: string; spend: string }>(
        `SELECT account_name, platform, spend
         FROM (
           SELECT a.account_name, MAX(a.platform) AS platform, SUM(a.spend) AS spend,
                  MAX(COALESCE(mc.status, gc.status)) AS status
           FROM ad_spend_records a
           LEFT JOIN meta_campaigns mc ON mc.id = a.meta_campaign_id
           LEFT JOIN google_ads_campaigns gc ON gc.id = a.google_campaign_id
           WHERE ${activeSpend.where}
           GROUP BY a.account_name
         ) c
         WHERE status IS DISTINCT FROM 'INACTIVE'
         ORDER BY spend DESC`,
        activeSpend.params
      ),
      // One row per project: CRM leads + ad spend, joined on property id
      // (property_id NULL = "Not set").
      query<{
        property_id: string | null; property_name: string | null; spend: string; total: string; qualified: string; follow_ups: string;
        unqualified: string; rnr: string; low_budget: string; other_req: string;
      }>(
        `WITH lead_rows AS (
           SELECT l.property_id, COALESCE(l.property_id::text, 'none') AS project_key,
                  count(*) AS total,
                  count(*) FILTER (WHERE l.status_code = ANY($1::text[]) OR ${RNR_PICKED_UP_SQL("l")}) AS qualified,
                  count(*) FILTER (WHERE l.status_code = 'FOLLOWUP') AS follow_ups,
                  count(*) FILTER (WHERE ${UNQUALIFIED_LEAD_SQL("l")}) AS unqualified,
                  count(*) FILTER (WHERE l.status_code = 'RNR') AS rnr,
                  count(*) FILTER (WHERE l.status_code = 'LOW_BUDGET') AS low_budget,
                  count(*) FILTER (WHERE l.status_code = 'OTHER_REQUIREMENT') AS other_req
           FROM leads l
           WHERE ${projectLeads.where}
           GROUP BY l.property_id
         ),
         spend_rows AS (
           SELECT a.property_id, COALESCE(a.property_id::text, 'none') AS project_key, SUM(a.spend) AS spend
           FROM ad_spend_records a
           WHERE ${projectSpend.where}
           GROUP BY a.property_id
         )
         SELECT COALESCE(lr.property_id, sr.property_id) AS property_id,
                p.name AS property_name,
                COALESCE(sr.spend, 0) AS spend,
                COALESCE(lr.total, 0) AS total,
                COALESCE(lr.qualified, 0) AS qualified,
                COALESCE(lr.follow_ups, 0) AS follow_ups,
                COALESCE(lr.unqualified, 0) AS unqualified,
                COALESCE(lr.rnr, 0) AS rnr,
                COALESCE(lr.low_budget, 0) AS low_budget,
                COALESCE(lr.other_req, 0) AS other_req
         FROM lead_rows lr
         FULL OUTER JOIN spend_rows sr ON sr.project_key = lr.project_key
         LEFT JOIN properties p ON p.id = COALESCE(lr.property_id, sr.property_id)
         ORDER BY COALESCE(sr.spend, 0) DESC, COALESCE(lr.total, 0) DESC`,
        [BUYER_CODES, ...projectLeads.params, ...projectSpend.params]
      ),
      // Project-wise Site Visits. "Lead …" = distinct leads, "SV …" =
      // site-visit appointments (see reports/siteVisitSql.ts, dated by
      // scheduled_at; missed = ever missed, even if later rescheduled). SV Completed / Booked = lead status, leads created in range.
      query<{
        property_id: string | null; property_name: string | null; total: string; lead_scheduled: string;
        sv_scheduled: string; lead_missed: string; sv_missed: string; completed: string; booked: string;
        qualified: string; unqualified: string; sv_status_leads: string;
      }>(
        `WITH sv AS (
           SELECT l.property_id, COALESCE(l.property_id::text, 'none') AS project_key,
                  count(*) AS total,
                  count(DISTINCT fc.lead_id) AS lead_scheduled,
                  count(*) FILTER (WHERE fc.status = 'UPCOMING') AS sv_scheduled,
                  count(DISTINCT fc.lead_id) FILTER (WHERE ${FOLLOWUP_EVER_MISSED_SQL}) AS lead_missed,
                  count(*) FILTER (WHERE ${FOLLOWUP_EVER_MISSED_SQL}) AS sv_missed
           FROM followup_calls fc
           JOIN leads l ON l.id = fc.lead_id
           WHERE ${IS_SITE_VISIT_FOLLOWUP_SQL}
             AND ($1::date IS NULL OR (fc.scheduled_at AT TIME ZONE $5)::date >= $1::date)
             AND ($2::date IS NULL OR (fc.scheduled_at AT TIME ZONE $5)::date <= $2::date)
             AND ${svLeads.where}
           GROUP BY l.property_id
         ),
         st AS (
           SELECT l.property_id, COALESCE(l.property_id::text, 'none') AS project_key,
                  count(*) FILTER (WHERE l.status_code = 'SITE_VISIT_DONE') AS completed,
                  count(*) FILTER (WHERE l.status_code = 'BOOKED') AS booked,
                  count(*) FILTER (WHERE ${QUALIFIED_LEAD_SQL("l")}) AS qualified,
                  count(*) FILTER (WHERE ${UNQUALIFIED_LEAD_SQL("l")}) AS unqualified,
                  count(*) FILTER (WHERE l.status_code IN ('SITE_VISIT_SCHEDULED', 'SITE_VISIT_DONE')) AS sv_status_leads
           FROM leads l
           WHERE ${statusLeads.where}
           GROUP BY l.property_id
         )
         SELECT COALESCE(sv.property_id, st.property_id) AS property_id,
                p.name AS property_name,
                COALESCE(sv.total, 0) AS total,
                COALESCE(sv.lead_scheduled, 0) AS lead_scheduled,
                COALESCE(sv.sv_scheduled, 0) AS sv_scheduled,
                COALESCE(sv.lead_missed, 0) AS lead_missed,
                COALESCE(sv.sv_missed, 0) AS sv_missed,
                COALESCE(st.completed, 0) AS completed,
                COALESCE(st.booked, 0) AS booked,
                COALESCE(st.qualified, 0) AS qualified,
                COALESCE(st.unqualified, 0) AS unqualified,
                COALESCE(st.sv_status_leads, 0) AS sv_status_leads
         FROM sv
         FULL OUTER JOIN st ON st.project_key = sv.project_key
         LEFT JOIN properties p ON p.id = COALESCE(sv.property_id, st.property_id)
         WHERE COALESCE(sv.total, 0) + COALESCE(st.completed, 0) + COALESCE(st.booked, 0) > 0
         ORDER BY COALESCE(sv.total, 0) DESC, COALESCE(st.completed, 0) DESC`,
        [dateFrom ?? null, dateTo ?? null, ...svLeads.params, ...statusLeads.params]
      )
    ]);

    const k = kpiResult.rows[0];
    // Active Campaigns is campaign information — only for users with access.
    const showCampaigns = await canViewCampaigns(req.user!.sub);
    sendOk(res, {
      kpis: {
        activeCampaigns: showCampaigns ? campaignResult.rows.length : 0,
        totalLeads: Number(k?.total ?? 0),
        qualified: Number(k?.qualified ?? 0),
        rnr: Number(k?.rnr ?? 0),
        followUps: Number(k?.follow_ups ?? 0),
        callBacks: Number(k?.call_backs ?? 0),
        siteVisits: Number(k?.site_visits ?? 0)
      },
      activeCampaignList: showCampaigns ? campaignResult.rows.map(r => ({ name: r.account_name, platform: r.platform, spend: Number(r.spend) })) : [],
      siteVisitsByProject: siteVisitResult.rows.map(r => ({
        propertyId: r.property_id,
        propertyName: r.property_name,
        totalSiteVisits: Number(r.total),
        leadsScheduled: Number(r.lead_scheduled),
        svScheduled: Number(r.sv_scheduled),
        leadsCompleted: Number(r.completed),
        leadsMissed: Number(r.lead_missed),
        svMissed: Number(r.sv_missed),
        booked: Number(r.booked),
        qualified: Number(r.qualified),
        unqualified: Number(r.unqualified),
        // Leads in Site Visit Scheduled/Done — Q2SV % = this ÷ qualified (same as Leads Analytics' QL→SV %)
        siteVisitLeads: Number(r.sv_status_leads)
      })),
      byProject: projectResult.rows.map(r => ({
        propertyId: r.property_id,
        propertyName: r.property_name,
        spend: Number(r.spend),
        totalLeads: Number(r.total),
        qualified: Number(r.qualified),
        followUps: Number(r.follow_ups),
        // Same "unqualified" as the Campaigns page (UNQUALIFIED_CODES).
        unqualified: Number(r.unqualified),
        rnr: Number(r.rnr),
        lowBudget: Number(r.low_budget),
        otherRequirement: Number(r.other_req)
      }))
    });
  })
);

const marketingReportStatsQuerySchema = z.object({
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dateFrom must be YYYY-MM-DD").optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dateTo must be YYYY-MM-DD").optional()
});

/**
 * Backend counterpart to MarketingReports.tsx — the "Overall" summary
 * cards (Lead Quality, Visit Conversion, Booking ROI) plus the "By Ad
 * Account" and "Property-wise" tables' lead-derived numbers (CPL/spend
 * stay client-side from the already-fetched adSpendRecords, same split
 * as Campaigns' own campaign-lead-stats above). Campaign matching is the
 * exact-string rule reportMetrics.ts's computeCampaignAttributedSpend
 * always used (l.campaign = ad_spend's account_name, case-sensitive, no
 * COALESCE-to-source fallback) — deliberately stricter than campaign-
 * lead-stats' LOWER(COALESCE(...)) join, matching what this page's own
 * accountRows always did. byCampaign/byProperty only return rows with at
 * least one matching lead; the frontend already drives the full account/
 * property list from adSpendRecords/properties and looks these up,
 * zero-defaulting whatever isn't present here.
 */
adSpendRouter.get(
  "/marketing-report-stats",
  validate({ query: marketingReportStatsQuerySchema }),
  asyncHandler(async (req, res) => {
    const { dateFrom, dateTo } = req.query as unknown as { dateFrom?: string; dateTo?: string };
    const dateBounds = `($1::date IS NULL OR (l.created_at AT TIME ZONE $3)::date >= $1::date)
         AND ($2::date IS NULL OR (l.created_at AT TIME ZONE $3)::date <= $2::date)`;
    const baseParams = [dateFrom ?? null, dateTo ?? null, BUSINESS_TIMEZONE];

    const [overallResult, byCampaignResult, byPropertyResult] = await Promise.all([
      query<{
        buyer_count: string; non_buyer_count: string; converted_count: string;
        total_count: string; booking_value: string; booking_count: string;
      }>(
        `SELECT count(*) FILTER (WHERE l.status_code = ANY($4::text[]) OR ${RNR_PICKED_UP_SQL("l")}) AS buyer_count,
                count(*) FILTER (WHERE l.status_code = ANY($5::text[]) OR ${RNR_NOT_PICKED_UP_SQL("l")}) AS non_buyer_count,
                count(*) FILTER (WHERE l.status_code = ANY($6::text[])) AS converted_count,
                count(*) AS total_count,
                COALESCE(SUM(${BOOKING_VALUE_SQL("l")}), 0) AS booking_value,
                count(*) FILTER (WHERE l.status_code = 'BOOKED') AS booking_count
         FROM leads l
         WHERE ${dateBounds}`,
        [...baseParams, BUYER_CODES, NON_BUYER_CODES, VISIT_CODES]
      ),
      query<{ campaign: string; buyer_count: string; non_buyer_count: string; booking_value: string }>(
        `SELECT l.campaign,
                count(*) FILTER (WHERE l.status_code = ANY($4::text[]) OR ${RNR_PICKED_UP_SQL("l")}) AS buyer_count,
                count(*) FILTER (WHERE l.status_code = ANY($5::text[]) OR ${RNR_NOT_PICKED_UP_SQL("l")}) AS non_buyer_count,
                COALESCE(SUM(${BOOKING_VALUE_SQL("l")}), 0) AS booking_value
         FROM leads l
         WHERE l.campaign IS NOT NULL AND ${dateBounds}
         GROUP BY l.campaign`,
        [...baseParams, BUYER_CODES, NON_BUYER_CODES]
      ),
      query<{ property_name: string; leads_count: string; booking_value: string; booking_count: string }>(
        `SELECT p.name AS property_name,
                count(*) AS leads_count,
                COALESCE(SUM(${BOOKING_VALUE_SQL("l")}), 0) AS booking_value,
                count(*) FILTER (WHERE l.status_code = 'BOOKED') AS booking_count
         FROM leads l
         JOIN properties p ON p.id = l.property_id
         WHERE ${dateBounds}
         GROUP BY p.name`,
        baseParams
      )
    ]);

    const o = overallResult.rows[0];
    sendOk(res, {
      overall: {
        buyerCount: Number(o?.buyer_count ?? 0),
        nonBuyerCount: Number(o?.non_buyer_count ?? 0),
        convertedCount: Number(o?.converted_count ?? 0),
        totalCount: Number(o?.total_count ?? 0),
        bookingValue: Number(o?.booking_value ?? 0),
        bookingCount: Number(o?.booking_count ?? 0)
      },
      byCampaign: byCampaignResult.rows.map(r => ({
        campaign: r.campaign,
        buyerCount: Number(r.buyer_count),
        nonBuyerCount: Number(r.non_buyer_count),
        bookingValue: Number(r.booking_value)
      })),
      byProperty: byPropertyResult.rows.map(r => ({
        property: r.property_name,
        leadsCount: Number(r.leads_count),
        bookingValue: Number(r.booking_value),
        bookingCount: Number(r.booking_count)
      }))
    });
  })
);

/**
 * Manually wakes both platforms' ad-level sync jobs early instead of
 * waiting for their 6h interval — Campaign Deep Dive's Sync button. Fires
 * the same jobs with the same real rate-limit pacing/backoff already in
 * place; it starts them sooner, it does not bypass Meta's or Google's
 * actual rate limits, so a run can still take a while to fully land.
 * Returns immediately — { started: false } for a platform means a sync for
 * it was already in progress, or the 10-minute manual-trigger cooldown
 * (see metaAdSpendSync.ts) hasn't elapsed yet, not that this request failed.
 */
adSpendRouter.post(
  "/sync",
  requireAdminOrDepartment("MARKETING"),
  asyncHandler(async (_req, res) => {
    const meta = triggerMetaAdSpendSyncNow();
    const google = triggerGoogleAdsSpendSyncNow();
    sendOk(res, { meta, google });
  })
);
