import type { PgBoss } from "pg-boss";
import { logger } from "../utils/logger";
import { syncMetaAdSpend } from "./metaAdSpendSync";
import { syncGoogleAdsSpend } from "./googleAdsSpendSync";

/**
 * Meta + Google ad spend sync at fixed India times, run by the job queue
 * (pg-boss keeps the schedule in the database):
 *  - full:  the last 35 days, every night at 2 AM. If the server was down
 *           then, it runs once when the server is back.
 *  - today: today's numbers only, Active campaigns only, every hour from
 *           9 AM to 9 PM. A missed hour is skipped; the next one comes soon.
 * A deploy no longer starts a sync. A run that fails is tried again twice,
 * 5 minutes apart. The Sync button still starts a full run straight away.
 */
export type AdSpendSyncMode = "full" | "today";

export const AD_SPEND_SYNC_QUEUE = "ad-spend-sync";
export const AD_SPEND_SYNC_TZ = "Asia/Kolkata";
// expireInSeconds: how long a run may take before the queue counts it as
// failed and retries it. A full run waits out Meta's rate limits and can be
// slow, so it gets 12 hours; an hourly run gets 1 hour.
export const AD_SPEND_SCHEDULES = [
  { key: "nightly-full", cron: "0 2 * * *", mode: "full", missed: "once", expireInSeconds: 12 * 60 * 60 },
  { key: "hourly-today", cron: "0 9-21 * * *", mode: "today", missed: "skip", expireInSeconds: 60 * 60 }
] as const;

export async function startAdSpendSyncSchedule(boss: PgBoss): Promise<void> {
  await boss.createQueue(AD_SPEND_SYNC_QUEUE, { retryLimit: 2, retryDelay: 300 });
  await boss.work<{ mode: AdSpendSyncMode }>(AD_SPEND_SYNC_QUEUE, async ([job]) => {
    const mode = job.data.mode;
    logger.info({ jobId: job.id, mode }, "Scheduled ad spend sync starting");
    // Both run even if one fails; any failure fails the job, so the queue retries it.
    const results = await Promise.allSettled([syncMetaAdSpend(mode), syncGoogleAdsSpend(mode)]);
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    if (failed.length) throw new AggregateError(failed.map(r => r.reason), "Scheduled ad spend sync failed");
  });
  for (const s of AD_SPEND_SCHEDULES) {
    await boss.schedule(AD_SPEND_SYNC_QUEUE, s.cron, { mode: s.mode }, { tz: AD_SPEND_SYNC_TZ, key: s.key, missed: s.missed, expireInSeconds: s.expireInSeconds });
  }
  logger.info("Ad spend sync scheduled (full 35 days at 2 AM, today only hourly 9 AM-9 PM, India time)");
}
