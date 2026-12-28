import { pool } from "../db/pool";
import { logger } from "../utils/logger";
import { FINISHED_NOTIFICATION_SQL } from "../modules/notifications/notificationLifetime";

const POLL_INTERVAL_MS = 60 * 60_000; // hourly — this is storage cleanup, not a live-facing alert

/**
 * Deletes the alerts nobody can see any more: past their time limit, or
 * opened (see notificationLifetime.ts). The bell already hides them, so this
 * only frees the space, at most an hour later.
 */
export async function deleteFinishedNotifications(): Promise<number> {
  const { rowCount } = await pool.query(`DELETE FROM notifications WHERE ${FINISHED_NOTIFICATION_SQL}`);
  if (rowCount) logger.info({ deleted: rowCount }, "Deleted finished notifications");
  return rowCount ?? 0;
}

export function startNotificationCleanupScheduler(): void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await deleteFinishedNotifications().catch((err) => logger.error({ err }, "Notification cleanup poll failed"));
    } finally {
      running = false;
    }
  };
  setInterval(tick, POLL_INTERVAL_MS).unref();
  logger.info(`Notification cleanup scheduler started (poll every ${POLL_INTERVAL_MS / 1000}s)`);
}
