"use client";

import { useEffect, useState } from "react";
import type { Lead, LeadLog } from "@/context/AppContext";
import { apiGetLead } from "@/lib/apiClient";
import { waitOutRateLimit } from "@/lib/rateLimitWait";

/**
 * Lead lists carry only each lead's latest history entry (GET /leads?history=latest).
 * The Activity History needs all of it (its from → to labels read earlier entries),
 * so this loads the lead once when it's shown. Returns null while that is loading.
 * A lead that already has its full history (historyNotLoaded 0) makes no call.
 */
export function useFullLeadHistory(lead: Lead | null, enabled = true): LeadLog[] | null {
  const leadId = lead?.id;
  const missing = lead?.historyNotLoaded ?? 0;
  // A new entry on the lead (a note, a status change) loads it again.
  const key = lead ? `${lead.id}|${lead.logs.length}|${lead.logs[lead.logs.length - 1]?.timestamp ?? ""}` : "";
  const [loaded, setLoaded] = useState<{ key: string; leadId: string; logs: LeadLog[] | null } | null>(null);

  useEffect(() => {
    if (!enabled || !leadId || missing === 0) return;
    let cancelled = false;
    // Over the per-minute call limit: wait and try again rather than show a partial history.
    waitOutRateLimit(() => apiGetLead(leadId))
      .then(row => {
        if (!cancelled) setLoaded({ key, leadId, logs: row.logs.map(l => ({ message: l.message, timestamp: l.timestamp, user: l.user })) });
      })
      .catch(() => {
        if (!cancelled) setLoaded({ key, leadId, logs: null }); // fall back to what the list has
      });
    return () => { cancelled = true; };
  }, [enabled, leadId, missing, key]);

  if (!lead) return null;
  if (missing === 0) return lead.logs;
  if (loaded?.leadId !== lead.id) return null;
  // While a newer entry reloads, the last full history stays on screen.
  if (loaded.logs) return loaded.logs;
  return loaded.key === key ? lead.logs : null; // the load failed: show what the list has
}
