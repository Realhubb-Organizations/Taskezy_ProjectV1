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
 * `enabled` is false (e.g. a tab that isn't open). While a new search is
 * asked for, the last numbers stay shown (no flicker while typing).
 */
export function useLeadPageCounts<P extends LeadPageCountsPart>(part: P, { search = "", enabled = true }: { search?: string; enabled?: boolean } = {}) {
  const { liveVersion } = useLiveRefresh("leads");
  const { manualRefreshSignal } = useApp();
  const key = `${part}|${search}`;
  const [state, setState] = useState<{ key: string; data: LeadPageCounts[P] | null } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    apiGetLeadPageCounts(part, search)
      .then(data => { if (!cancelled) setState({ key, data }); })
      .catch(() => { if (!cancelled) setState(prev => (prev?.key === key && prev.data ? prev : { key, data: null })); });
    return () => { cancelled = true; };
  }, [part, search, key, enabled, liveVersion, manualRefreshSignal]);

  return { data: state?.data ?? null, loading: enabled && !state };
}
