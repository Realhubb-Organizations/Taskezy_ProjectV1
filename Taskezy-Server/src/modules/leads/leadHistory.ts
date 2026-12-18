/**
 * GET /leads?history=latest (the website's lists): each lead keeps only its newest
 * history entries plus log_count, the number of entries the caller can see. The
 * Activity History loads the whole history from GET /leads/:id when a lead is opened.
 *
 * "Newest" = every entry at the latest time, in the list's own order: one action can
 * write several entries in one transaction (same created_at), and the screens'
 * "latest feedback" then picks among them exactly as it does from the full history.
 * Runs after leadForCaller, so entries hidden from the caller are already gone.
 * Saves the download, not database work: the query is the same as the full answer's.
 */
export function withLatestHistoryOnly<T extends { logs: { timestamp: string }[] }>(lead: T): T & { log_count: number } {
  const newest = lead.logs[lead.logs.length - 1]?.timestamp; // logs come ordered by created_at
  return { ...lead, logs: lead.logs.filter(l => l.timestamp === newest), log_count: lead.logs.length };
}
