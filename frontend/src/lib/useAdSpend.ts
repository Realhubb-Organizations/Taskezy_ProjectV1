"use client";

// Campaign spend, asked for by the page that shows it, only for what it shows:
// the chosen days, the short list of campaign names, or each ad's totals.
// Each refreshes when a Meta/Google sync finishes ("adspend"), never on lead
// changes. Until the first answer, load.ready is false; after that the last
// numbers stay on screen while newer ones of the same days load.

import { useEffect, useState } from "react";
import type { AdSpendRecord } from "@/context/AppContext";
import {
  apiListAdSpend, apiListAdSpendCampaigns, apiListAdLevelTotals,
  type ApiAdSpendRow, type ApiAdSpendCampaignRow, type ApiAdLevelTotalRow
} from "@/lib/apiClient";
import { useLiveRefresh } from "@/lib/useLiveRefresh";
import { NO_LOAD_YET, loadFailed, loadFinished, loadRetrying, type LoadState } from "@/lib/campaignTable";
import { isMarketing } from "@/lib/viewOnlyAccess";

/** The spend lists are Admin + Marketing only on the server; others would get a 403. */
export const canLoadAdSpend = (user: { role: string; department?: string | null } | null | undefined): boolean =>
  user?.role === "ADMIN" || isMarketing(user);

export function mapApiAdSpendToFrontend(row: ApiAdSpendRow): AdSpendRecord {
  return {
    id: row.id,
    platform: row.platform === "META" ? "Meta" : "Google",
    accountName: row.account_name,
    property: row.property_name || undefined,
    date: row.spend_date.slice(0, 10),
    spend: Number(row.spend),
    leadsGenerated: row.leads_generated,
    impressions: row.impressions === null || row.impressions === undefined ? null : Number(row.impressions),
    clicks: row.clicks === null || row.clicks === undefined ? null : Number(row.clicks),
    campaignStatus: row.campaign_status || undefined
  };
}

/** One campaign name with its platform and status (from its oldest row). */
export interface AdSpendCampaign {
  name: string;
  platform: "Meta" | "Google";
  campaignStatus?: "ACTIVE" | "INACTIVE";
  /** Any of its rows belongs to an Active campaign. */
  anyActive: boolean;
  /** Newest day with data, YYYY-MM-DD. */
  lastDay: string;
}

/** One ad's spend and platform-reported leads, added up over all days. */
export interface AdTotal {
  platform: "Meta" | "Google";
  adId: string;
  adName: string | null;
  creativeName?: string;
  adType?: string;
  adSetName: string;
  campaignName: string;
  spend: number;
  leadsGenerated: number;
}

const mapCampaign = (row: ApiAdSpendCampaignRow): AdSpendCampaign => ({
  name: row.account_name,
  platform: row.platform === "META" ? "Meta" : "Google",
  campaignStatus: row.campaign_status || undefined,
  anyActive: !!row.any_active,
  lastDay: row.last_day.slice(0, 10)
});

const mapAdTotal = (row: ApiAdLevelTotalRow): AdTotal => ({
  platform: row.platform === "META" ? "Meta" : "Google",
  adId: row.ad_id,
  adName: row.ad_name,
  creativeName: row.creative_name || undefined,
  adType: row.ad_type || undefined,
  adSetName: row.ad_set_name,
  campaignName: row.campaign_name,
  spend: row.spend,
  leadsGenerated: row.leads_generated
});

/** A campaign row from the name list, in the shape buildCampaignsList reads (no spend). */
export const campaignAsRecord = (c: AdSpendCampaign): AdSpendRecord => ({
  id: c.name, platform: c.platform, accountName: c.name, date: c.lastDay,
  spend: 0, leadsGenerated: 0, impressions: null, clicks: null, campaignStatus: c.campaignStatus
});

function useAdSpendRead<T>(key: string, load: () => Promise<T>, empty: T, enabled: boolean, retry: number) {
  const { liveVersion } = useLiveRefresh("adspend");
  const [shown, setShown] = useState<{ key: string | null; data: T }>({ key: null, data: empty });
  const [state, setState] = useState<LoadState>(NO_LOAD_YET);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setState(prev => (prev.failed ? loadRetrying(prev) : prev));
    load()
      .then(result => { if (cancelled) return; setShown({ key, data: result }); setState(loadFinished()); })
      .catch(() => { if (!cancelled) setState(loadFailed); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled, liveVersion, retry]);
  // A refresh keeps the numbers on screen; other days' numbers never pass as
  // these, so new dates show the loading line (or "—" if they fail) until they arrive.
  if (shown.key !== key) return { data: empty, load: { ready: false, failed: state.failed } };
  return { data: shown.data, load: state };
}

const NO_RECORDS: AdSpendRecord[] = [];
const NO_CAMPAIGNS: AdSpendCampaign[] = [];
const NO_ADS: AdTotal[] = [];

/** Campaign-day rows for these days (both inclusive); no dates = every day. */
export function useAdSpendRows(range: { dateFrom?: string; dateTo?: string }, enabled = true, retry = 0) {
  const { dateFrom, dateTo } = range;
  const { data, load } = useAdSpendRead(
    JSON.stringify([dateFrom ?? null, dateTo ?? null]),
    () => apiListAdSpend({ dateFrom, dateTo }).then(rows => rows.map(mapApiAdSpendToFrontend)),
    NO_RECORDS, enabled, retry
  );
  return { rows: data, load };
}

/** Every campaign name ever synced, with its platform and status. */
export function useAdSpendCampaigns(enabled = true, retry = 0) {
  const { data, load } = useAdSpendRead("campaigns", () => apiListAdSpendCampaigns().then(rows => rows.map(mapCampaign)), NO_CAMPAIGNS, enabled, retry);
  return { campaigns: data, load };
}

/** Each ad's all-time totals (Campaign Deep Dive, Ad Set Name column). */
export function useAdTotals(enabled = true, retry = 0) {
  const { data, load } = useAdSpendRead("ads", () => apiListAdLevelTotals().then(rows => rows.map(mapAdTotal)), NO_ADS, enabled, retry);
  return { ads: data, load };
}
