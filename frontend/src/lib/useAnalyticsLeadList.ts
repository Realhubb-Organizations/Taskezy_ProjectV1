"use client";

import { useEffect, useRef, useState } from "react";
import {
  apiListDataCallingAnalyticsLeads,
  type DataCallingAnalyticsLeadRow,
  type DataCallingAnalyticsPick,
  type DataCallingAnalyticsScope
} from "./apiClient";
import { useLiveRefresh } from "./useLiveRefresh";

/**
 * The leads behind one Data Calling Analytics number (a card, or a Performance
 * table number), a page at a time from the server, with the list's own search
 * (350 ms after typing stops) and Call Result filter. `pick` null = no list open.
 * `onError` runs when a page of the list can't be loaded.
 */
export function useAnalyticsLeadList(pick: DataCallingAnalyticsPick | null, scope: DataCallingAnalyticsScope, onError: () => void) {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [callResults, setCallResults] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const [answer, setAnswer] = useState<{ listKey: string; rows: DataCallingAnalyticsLeadRow[]; totalCount: number; callResultOptions: string[] } | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 350);
    return () => clearTimeout(t);
  }, [search]);

  // Another list (or another range / Sub-Source) starts fresh: no search, no filter, page 1
  // (reset while rendering, so the first request already asks without them).
  const listKey = JSON.stringify([pick, scope]);
  const [seenListKey, setSeenListKey] = useState(listKey);
  if (seenListKey !== listKey) {
    setSeenListKey(listKey);
    setSearch("");
    setDebouncedSearch("");
    setCallResults([]);
    setPage(1);
  }

  const key = JSON.stringify([listKey, debouncedSearch.trim(), callResults, page, rowsPerPage]);
  const { liveVersion } = useLiveRefresh("leads");
  const errorShownFor = useRef<string | null>(null); // once per page, not on every live update
  useEffect(() => {
    if (!pick) return;
    let cancelled = false;
    apiListDataCallingAnalyticsLeads(scope, pick, { search: debouncedSearch.trim(), callResults, page, pageSize: rowsPerPage })
      .then(r => {
        if (cancelled) return;
        setAnswer({ listKey, rows: r.rows, totalCount: r.totalCount, callResultOptions: r.callResultOptions });
        // The list got shorter (a live update) and this page is gone: the server sent the last page.
        if (r.page !== page) setPage(r.page);
      })
      .catch(() => {
        if (cancelled) return;
        setAnswer({ listKey, rows: [], totalCount: 0, callResultOptions: [] });
        if (errorShownFor.current === key) return;
        errorShownFor.current = key;
        onError();
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` covers pick, scope, search, filter and page
  }, [key, liveVersion]);

  // While another page, search or filter of the same list loads, its last rows stay.
  const sameList = answer?.listKey === listKey ? answer : null;
  return {
    rows: sameList?.rows ?? [],
    totalCount: sameList?.totalCount ?? 0,
    /** No answer yet for this list. */
    waiting: !!pick && !sameList,
    /** The Call Result filter's choices: the Call Results in the whole list. */
    callResultOptions: sameList?.callResultOptions ?? [],
    search,
    setSearch: (v: string) => { setSearch(v); setPage(1); },
    callResults,
    setCallResults: (v: string[]) => { setCallResults(v); setPage(1); },
    page,
    setPage,
    rowsPerPage,
    setRowsPerPage: (n: number) => { setRowsPerPage(n); setPage(1); }
  };
}
