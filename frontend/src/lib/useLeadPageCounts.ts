"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/context/AppContext";
import { apiGetLeadPageCounts } from "./apiClient";
import type { LeadPageCounts, LeadPageCountsPart } from "./leadPageCounts";
import { useLiveRefresh } from "./useLiveRefresh";

/**
 * One part of GET /leads/page-counts, asked again when leads change (live)
 * or on Refresh. `data` is null until the first answer, or if it couldn't be loaded;
 * a failed refresh keeps the numbers already shown. Asks nothing while
 * `enabled` is false (e.g. a tab that isn't open).
 */
export function useLeadPageCounts<P extends LeadPageCountsPart>(part: P, { enabled = true }: { enabled?: boolean } = {}) {
  const { liveVersion } = useLiveRefresh("leads");
  const { manualRefreshSignal } = useApp();
  const [state, setState] = useState<{ part: P; data: LeadPageCounts[P] | null } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    apiGetLeadPageCounts(part)
      .then(data => { if (!cancelled) setState({ part, data }); })
      .catch(() => { if (!cancelled) setState(prev => (prev?.part === part && prev.data ? prev : { part, data: null })); });
    return () => { cancelled = true; };
  }, [part, enabled, liveVersion, manualRefreshSignal]);

  return { data: state?.data ?? null, loading: enabled && !state };
}
