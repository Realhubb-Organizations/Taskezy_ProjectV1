// Copied from the website: frontend/src/lib/campaignTable.ts (keep the two the same).
// What the Campaigns page shows while its data loads, when a load fails, and
// when the table has no rows — so it never looks empty without a reason.
//
// No "@/..." imports, so tests/campaignTable.test.mjs can load this file directly.

/** ready: loaded at least once (those numbers stay on screen). failed: the latest try failed. */
export interface LoadState { ready: boolean; failed: boolean }

export const NO_LOAD_YET: LoadState = { ready: false, failed: false };
export const loadFinished = (): LoadState => ({ ready: true, failed: false });
export const loadFailed = (prev: LoadState): LoadState => ({ ...prev, failed: true });
export const loadRetrying = (prev: LoadState): LoadState => ({ ...prev, failed: false });

/** Two requests that only make sense together. */
export const bothLoads = (a: LoadState, b: LoadState): LoadState => ({ ready: a.ready && b.ready, failed: a.failed || b.failed });

/** First load still running: nothing to show yet, and no failure either. */
export const isLoading = (load: LoadState): boolean => !load.ready && !load.failed;

/**
 * With no status picked, the table shows Active campaigns only. When none of
 * the campaigns in the date range is Active, it shows all of them instead of nothing.
 */
export function matchesDefaultStatus(status: string, statusesInRange: string[]): boolean {
  return status === "Active" || !statusesInRange.includes("Active");
}

export interface EmptyTable {
  load: LoadState;
  preset: string;
  /** Days are YYYY-MM-DD. */
  today: string;
  /** Newest day with campaign data, if there is any. */
  latestDay: string | null;
  campaignsInRange: number;
}

/** The text for a campaigns table without rows; `otherwise` when nothing is wrong, just no match. */
export function emptyCampaignsText({ load, preset, today, latestDay, campaignsInRange }: EmptyTable, otherwise = "No campaigns found matching filter."): string {
  if (!load.ready && load.failed) return "Couldn't load campaign data.";
  const waitingForToday = preset === "today" && campaignsInRange === 0 && (latestDay === null || latestDay < today);
  if (!waitingForToday) return otherwise;
  const waiting = "Today's campaign data hasn't arrived from Meta/Google yet.";
  if (latestDay === null) return waiting;
  const day = new Date(`${latestDay}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
  return `${waiting} Latest data is for ${day}.`;
}
