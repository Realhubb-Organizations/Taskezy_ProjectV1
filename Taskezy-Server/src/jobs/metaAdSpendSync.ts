import { logger } from "../utils/logger";
import {
  getCampaignDailyInsights,
  getCampaigns,
  extractLeadCount,
  isCampaignActive,
  getAdSetsForCampaign,
  getAdsForCampaign,
  getAdDailyInsights,
  type MetaCampaign
} from "../modules/meta/meta-client";
import * as metaRepo from "../modules/meta/meta.repository";
import { runDailyMetaHealthChecks } from "../modules/meta/metaHealthAlerts";
import { businessDateOffset } from "../utils/businessDate";
import { broadcastDataChanged } from "../utils/dataChanged";
import type { AdSpendSyncMode } from "./adSpendSyncSchedule";

const LOOKBACK_DAYS = 35; // covers the Reports page's "Last 30 Days" preset with buffer for late-arriving data
// An ad's FIRST ever insights pull uses this much wider window instead of
// the normal 35 days — see hasAdLevelSpendRecordsForAd's comment. 365 days
// comfortably covers this business's real campaign lifespans without
// pushing into Meta's harder historical limits (~37 months).
const FIRST_SYNC_LOOKBACK_DAYS = 365;

// Caps how many campaigns can trigger the one-time 365-day campaign-level
// backfill (see hasOlderCampaignSpendHistory) in a single full run. Without
// this, the first cycle after this shipped would try to wide-backfill every
// existing campaign across every ad account at once — a much bigger burst
// than the per-ad version ever sees, risking Meta's per-ad-account rate
// limit and delaying the fresh-data sync the still-ACTIVE campaigns need
// that same cycle. Campaigns past the cap just get their normal 35-day sync
// this cycle and take their turn on a later one — raise this if rate limits
// comfortably allow it, lower it if cycles start failing.
const MAX_WIDE_BACKFILLS_PER_CYCLE = 5;

// A finished campaign Meta says spent nothing in the last FIRST_SYNC_LOOKBACK_DAYS
// (the furthest this sync ever reads; from the campaign list itself): never
// spent, or spent only before that. Nothing here could read anything for it,
// yet its ad tree was re-read every cycle (ad sets + ads + a year of insights
// per ad, all empty) and it took the full-year re-read slots — 77 campaigns
// on production. Unknown spend (Meta didn't return it) or a campaign that is
// running again is read as before.
function finishedWithoutSpend(campaign: MetaCampaign): boolean {
  return !isCampaignActive(campaign) && campaign.windowSpend === 0;
}

function isoDateNDaysAgo(n: number): string {
  return businessDateOffset(-n);
}

/**
 * Pulls real spend + platform-reported lead counts from Meta's Insights API
 * for every campaign under every connected ad account, and upserts them into
 * ad_spend_records — the same table Marketing Reports has always read from,
 * previously only ever populated by manual/seed data (i.e. always empty in
 * production). One insights call per campaign (time_increment=1 returns the
 * whole window's daily rows in one response), not one call per day.
 *
 * Also pulls each campaign's real ad sets and ads (with each ad's own
 * creative name), and real per-ad daily spend/leads — one insights call per
 * ad, since Meta doesn't offer a single call for a campaign's whole ad-set/
 * ad tree the way it does for campaign-level daily insights. Feeds Campaign
 * Deep Dive's Ad Set Name / Ad creative Name columns and a real per-ad CPL.
 */
let isSyncing = false;
let lastCompletedAt = 0;

// Caps how often the manual "Sync Now" button (see triggerMetaAdSpendSyncNow
// below) can actually start a fresh cycle. With potentially 4 admins each
// free to click it throughout the day, isSyncing alone only stops two runs
// overlapping — it does nothing to stop five separate full cycles (each one
// calling every ACTIVE campaign's insights endpoint) piling up on top of the
// scheduled ones. This bounds that to roughly one extra cycle every 10
// minutes, worst case, regardless of how many admins click it.
const MANUAL_TRIGGER_COOLDOWN_MS = 10 * 60 * 1000;

export async function syncMetaAdSpend(mode: AdSpendSyncMode): Promise<void> {
  if (isSyncing) {
    logger.info({ mode }, "Meta ad spend sync already in progress — skipping this trigger");
    return;
  }
  isSyncing = true;
  try {
    await runSync(mode);
    // Only a full run starts the Sync button's cooldown; the small hourly one doesn't.
    if (mode === "full") lastCompletedAt = Date.now();
  } finally {
    isSyncing = false;
  }
}

async function runSync(mode: AdSpendSyncMode): Promise<void> {
  // "today": only today's numbers, only for Active campaigns (the hourly run);
  // "full": the last 35 days and the one-time re-reads below (nightly + Sync button).
  const todayOnly = mode === "today";
  const adAccounts = await metaRepo.listActiveAdAccounts();
  if (adAccounts.length === 0) {
    logger.info("Meta ad spend sync: no active ad accounts to sync — skipping this cycle");
    return;
  }

  const since = isoDateNDaysAgo(todayOnly ? 0 : LOOKBACK_DAYS);
  const until = isoDateNDaysAgo(0);
  const wideSince = isoDateNDaysAgo(FIRST_SYNC_LOOKBACK_DAYS);
  // Every ad account's campaigns first, so this cycle's re-read slots can be
  // given out across all accounts at once.
  const items: { account: (typeof adAccounts)[number]; campaign: MetaCampaign }[] = [];
  for (const account of adAccounts) {
    try {
      for (const campaign of await getCampaigns(account.id, account.userToken, { spendWindow: { since: wideSince, until } })) {
        if (todayOnly && !isCampaignActive(campaign)) continue;
        items.push({ account, campaign });
      }
    } catch (err) {
      logger.error({ err, adAccountId: account.id }, "Could not fetch campaigns for ad account — skipping this account this cycle");
    }
  }

  // This cycle's full-year re-reads, decided up front across all accounts
  // (capped per cycle so a large backlog can't all fire at once):
  //  - campaign level: rows saved before the lead-count fix (migration 056)
  //    that still hold the old ~5x number come FIRST; then the one-time wide
  //    backfill for campaigns with no history older than the normal window
  //    (see hasOlderCampaignSpendHistory). Young campaigns always match that
  //    second rule, and Meta lists them first, so without this order they
  //    took every slot and old counts were never corrected.
  //  - ad level: campaigns whose per-ad rows still hold the old count, in
  //    Meta's list order as before.
  // A finished campaign with no spend in the window has nothing to read, so
  // it gets no slot (and no further calls in the loop below). Meta's "no
  // spend" is only trusted when Taskezy has saved no spend in that window
  // either; older saved numbers are kept as they are.
  const skipReadsFor = new Set<string>();
  for (const { campaign } of items) {
    if (!finishedWithoutSpend(campaign)) continue;
    try {
      if (!(await metaRepo.hasCampaignSpendSince(campaign.id, wideSince))) skipReadsFor.add(campaign.id);
    } catch (err) {
      logger.warn({ err, campaignId: campaign.id }, "Could not check this campaign's saved spend; it is read as usual this cycle");
    }
  }
  const needsRecount = new Set<string>();
  const noOlderHistory = new Set<string>();
  const needsAdRecount = new Set<string>();
  for (const { campaign } of todayOnly ? [] : items) { // full runs only
    if (skipReadsFor.has(campaign.id)) continue;
    try {
      if (await metaRepo.hasUncorrectedCampaignLeadCounts(campaign.id, wideSince)) needsRecount.add(campaign.id);
      else if (!(await metaRepo.hasOlderCampaignSpendHistory(campaign.id, since))) noOlderHistory.add(campaign.id);
      if (await metaRepo.hasUncorrectedAdLeadCountsForCampaign(campaign.id, wideSince)) needsAdRecount.add(campaign.id);
    } catch (err) {
      logger.warn({ err, campaignId: campaign.id }, "Could not check whether this campaign needs a full re-read; it gets the normal read this cycle");
    }
  }
  const ids = (list: typeof items) => list.map(i => i.campaign.id);
  const wideReads = new Set(
    ids([...items.filter(i => needsRecount.has(i.campaign.id)), ...items.filter(i => noOlderHistory.has(i.campaign.id))])
      .slice(0, MAX_WIDE_BACKFILLS_PER_CYCLE)
  );
  const adRecounts = new Set(ids(items.filter(i => needsAdRecount.has(i.campaign.id))).slice(0, MAX_WIDE_BACKFILLS_PER_CYCLE));
  // The lead-count corrections run first (a few cheap campaign-level reads),
  // so a slow cycle (Meta rate limits on the ad-set reads) or a restart can't
  // keep them waiting; everything else keeps its usual order.
  const correctingNow = (i: (typeof items)[number]) => wideReads.has(i.campaign.id) && needsRecount.has(i.campaign.id);
  const ordered = [...items.filter(correctingNow), ...items.filter(i => !correctingNow(i))];

  for (const { account, campaign } of ordered) {
    const status = isCampaignActive(campaign) ? "ACTIVE" : "INACTIVE";
    const skipReads = skipReadsFor.has(campaign.id);
    try {
      const propertyId = await metaRepo.upsertCampaign({ id: campaign.id, adAccountId: account.id, name: campaign.name, status });
      if (skipReads) continue; // name/status saved; no spend, leads or ads to read

      const needsWideBackfill = wideReads.has(campaign.id);
      const campaignSince = needsWideBackfill ? wideSince : since;

      const dailyInsights = await getCampaignDailyInsights(campaign.id, account.userToken, campaignSince, until);
      for (const day of dailyInsights) {
        await metaRepo.upsertSpendRecord({
          campaignId: campaign.id,
          accountName: campaign.name,
          propertyId,
          spendDate: day.date_start,
          spend: Number(day.spend) || 0,
          leadsGenerated: extractLeadCount(day),
          impressions: day.impressions !== undefined && day.impressions !== "" ? Number(day.impressions) || 0 : null,
          clicks: day.clicks !== undefined && day.clicks !== "" ? Number(day.clicks) || 0 : null
        });
      }
      if (needsWideBackfill) await metaRepo.markCampaignLeadCountsCorrected(campaign.id, wideSince);
    } catch (err) {
      logger.error({ err, campaignId: campaign.id }, "Could not sync insights for campaign — skipping, will retry next cycle");
    }

    // Real ad-set/ad/creative names + real per-ad daily spend/leads, for
    // Campaign Deep Dive's Ad Set Name / Ad creative Name columns and a
    // real per-ad CPL breakdown. Kept in its own try/catch, separate from
    // the campaign-level insights above, so a failure here (e.g. an ad
    // account missing ads_management on some ad sets) never blocks the
    // campaign-level spend sync that already worked before this existed.
    //
    // An INACTIVE campaign's ad tree is permanent history once it's
    // actually been backfilled with real insight numbers — re-fetching
    // all of it (ad sets + ads + one insights call per ad) for every one
    // of potentially 100+ ended campaigns on every full run is what
    // exhausts Meta's per-ad-account rate limit before the still-ACTIVE
    // campaigns (the ones that actually need fresh numbers) get a turn.
    // So finished campaigns are synced once, then skipped — but
    // hasAdSetsForCampaign alone only proves the ad tree was
    // discovered, not that it has real insight data: a campaign whose
    // narrow first-look window missed its ads' actual activity (see
    // FIRST_SYNC_LOOKBACK_DAYS below) would stay permanently skipped at
    // zero insights forever if that were the only check. Requiring real
    // insight rows too means a campaign stuck at zero keeps getting a
    // real chance (with the wide window) until it actually succeeds.
    // A finished campaign whose per-ad rows still hold the old ~5x lead
    // count (migration 056) gets one more pass to correct them, capped
    // per cycle and chosen up front like the campaign-level re-read above.
    const adRecount = adRecounts.has(campaign.id);
    if (skipReads) continue;
    if (!adRecount && status === "INACTIVE" && (await metaRepo.hasAdSetsForCampaign(campaign.id)) && (await metaRepo.hasAdLevelSpendRecordsForCampaign(campaign.id))) {
      continue;
    }

    try {
      const adSets = await getAdSetsForCampaign(campaign.id, account.userToken);
      for (const adSet of adSets) {
        await metaRepo.upsertAdSet({ id: adSet.id, campaignId: campaign.id, name: adSet.name, status: adSet.status });
      }

      const ads = await getAdsForCampaign(campaign.id, account.userToken);
      for (const ad of ads) {
        await metaRepo.upsertAd({
          id: ad.id,
          campaignId: campaign.id,
          adsetId: ad.adset_id,
          name: ad.name,
          creativeId: ad.creative?.id,
          creativeName: ad.creative?.name,
          status: ad.status
        });

        try {
          // First time this ad has ever had insights pulled: go back a
          // full year instead of the normal 35 days. Without this, an ad
          // whose campaign went INACTIVE (and so gets backfilled only
          // once, ever — see the skip above) before this ad was ever
          // checked would have its real activity window missed entirely
          // if it happened to fall outside that one narrow attempt,
          // leaving it permanently blank with zero insight rows even
          // though Meta genuinely has the data.
          const everSynced = await metaRepo.hasAdLevelSpendRecordsForAd(ad.id);
          const adWide = !everSynced || (adRecount && (await metaRepo.hasUncorrectedAdLeadCounts(ad.id, wideSince)));
          const adSince = adWide ? wideSince : since;
          const adInsights = await getAdDailyInsights(ad.id, account.userToken, adSince, until);
          for (const day of adInsights) {
            await metaRepo.upsertAdLevelSpendRecord({
              adId: ad.id,
              spendDate: day.date_start,
              spend: Number(day.spend) || 0,
              leadsGenerated: extractLeadCount(day)
            });
          }
          if (adWide) await metaRepo.markAdLeadCountsCorrected(ad.id, wideSince);
        } catch (err) {
          logger.error({ err, adId: ad.id }, "Could not sync insights for ad — skipping this ad, will retry next cycle");
        }
      }
    } catch (err) {
      logger.error({ err, campaignId: campaign.id }, "Could not sync ad sets/ads for campaign — skipping, will retry next cycle");
    }
  }

  // Lets a Campaigns page already open live-refresh its numbers instead of
  // needing a manual reload to see this cycle's new/backfilled rows — the
  // same `data-changed` mechanism every other live number on this app
  // already uses, not a new polling path.
  broadcastDataChanged("adspend");
  logger.info({ adAccounts: adAccounts.length, mode }, "Meta ad spend sync cycle complete");

  // Once a day, after the sync is done and the page refreshed: alert admins
  // when Meta leads can't reach Taskezy (modules/meta/metaHealthAlerts.ts).
  // After an hourly run, so the first one of the day lands at 9 AM, not at night.
  // Never throws, and gives up on the first Meta rate limit instead of waiting.
  if (todayOnly) await runDailyMetaHealthChecks(adAccounts);
}

/**
 * Lets an admin wake the same sync early from the UI (Campaign Deep Dive's
 * Sync button) instead of waiting for the next scheduled run (adSpendSyncSchedule.ts). Fires the exact
 * same job — same rate-limit pacing/backoff and same skip-already-backfilled
 * logic — it does not and cannot bypass Meta's per-ad-account rate limit,
 * it only starts checking for new data sooner. Returns immediately rather
 * than waiting for the (potentially long, rate-limit-bound) run to finish.
 */
export function triggerMetaAdSpendSyncNow(): { started: boolean; reason?: "in-progress" | "cooldown" } {
  if (isSyncing) return { started: false, reason: "in-progress" };
  if (Date.now() - lastCompletedAt < MANUAL_TRIGGER_COOLDOWN_MS) return { started: false, reason: "cooldown" };
  syncMetaAdSpend("full").catch(err => logger.error({ err }, "Manually triggered Meta ad spend sync failed"));
  return { started: true };
}
